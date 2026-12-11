/** Выбирает локальные позиции природных пропсов по готовым контурам тайла. */
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import { createSeededRandom } from '@fiefdom/shared/prng/seedRandom';
import type { GeometryParams } from '../config/geometryParams';
import { signedDistanceToPolygon } from './spots';
import type { TileBundle } from './tileMesh';

type Range = readonly [number, number];
interface Distribution { count: Range; scale: Range }
export interface NatureParams {
    enabled: boolean;
    trees: Distribution;
    bushes: Distribution;
    rocks: Distribution;
    clearance: { road: number; city: number; monastery: number; tileEdge: number; meeple: number };
}
export type NatureParamsInput = Partial<{
    [Key in keyof NatureParams]: NatureParams[Key] extends object ? Partial<NatureParams[Key]> : NatureParams[Key]
}>;
export const NATURE_CATEGORIES = ['trees', 'bushes', 'rocks'] as const;
export type NatureCategory = typeof NATURE_CATEGORIES[number];

export const DEFAULT_NATURE_PARAMS: Readonly<NatureParams> = {
    enabled: true,
    trees: { count: [0, 4], scale: [0.85, 1.15] },
    bushes: { count: [0, 3], scale: [0.8, 1.2] },
    rocks: { count: [0, 2], scale: [0.8, 1.2] },
    clearance: { road: 0.025, city: 0.035, monastery: 0.04, tileEdge: 0.04, meeple: 0.05 },
};

export function resolveNatureParams(input?: NatureParamsInput): NatureParams {
    const defaults = DEFAULT_NATURE_PARAMS;
    const range = (value: Range | undefined, fallback: Range, low: number, high: number, integer = false): Range => {
        if (!value || value.length !== 2 || !value.every(Number.isFinite)) return fallback;
        const clamp = (n: number) => Math.min(high, Math.max(low, integer ? Math.round(n) : n));
        return [clamp(Math.min(...value)), clamp(Math.max(...value))];
    };
    const distribution = (key: NatureCategory): Distribution => ({
        count: range(input?.[key]?.count, defaults[key].count, 0, 12, true),
        scale: range(input?.[key]?.scale, defaults[key].scale, 0.1, 3),
    });
    const clearance = { ...defaults.clearance };
    for (const key of Object.keys(clearance) as (keyof typeof clearance)[]) {
        const value = input?.clearance?.[key];
        if (typeof value === 'number' && Number.isFinite(value)) clearance[key] = Math.min(0.5, Math.max(0, value));
    }
    return {
        enabled: input?.enabled ?? defaults.enabled,
        trees: distribution('trees'), bushes: distribution('bushes'), rocks: distribution('rocks'), clearance,
    };
}

interface ModelFootprint { readonly radius: number }
export interface NatureSite<Model> {
    readonly model: Model;
    readonly category: NatureCategory;
    readonly x: number;
    readonly z: number;
    readonly yaw: number;
    readonly scale: number;
    readonly radius: number;
}

export function placeNature<Model extends ModelFootprint>(
    bundle: TileBundle,
    params: Pick<GeometryParams, 'nature' | 'walls' | 'spots' | 'roadCurbs' | 'shapes'>,
    models: Readonly<Record<NatureCategory, readonly Model[]>>,
    seed = bundle.geometrySeed ?? bundle.tileId,
    junctionRadius = (site: NonNullable<TileBundle['geometry']['junctionProps']>[number]) => site.size,
): NatureSite<Model>[] {
    const { nature, walls } = params;
    if (!nature.enabled || bundle.fieldPolygons.length === 0) return [];
    const { geometry } = bundle;
    const cities = bundle.features.filter(feature => feature.type === 'city')
        .flatMap(feature => geometry.tessellation.areas.get(feature.id) ?? []);
    const roads = [...geometry.clipping.clippedLines.values()].flat()
        .concat(geometry.decorations.plazas.map(ring => [ring]));
    const monastery = geometry.monastery;
    const gap = nature.clearance;
    // Учитываем максимально выступающие детали ещё до завершения региона.
    // Так готовые бордюры и башни не заставят менять композицию.
    const wall = walls.enabled
        ? Math.max((walls.wall.width + walls.gate.extraDepth) / 2, walls.tower.radius, walls.gate.towerRadius)
        : 0;
    const curb = params.roadCurbs.enabled ? params.shapes.road.width * params.roadCurbs.widthRatio : 0;
    const roadGap = gap.road * TILE_SIZE + curb;
    const cityGap = gap.city * TILE_SIZE + wall;
    const monasteryGap = gap.monastery * TILE_SIZE;
    const blockers = [...bundle.spots.values()].flatMap(({ meeple, shield }) => [
        { point: meeple, radius: params.spots.meepleRadius + gap.meeple * TILE_SIZE },
        ...(shield ? [{ point: shield, radius: params.spots.shieldRadius + params.spots.shieldMargin }] : []),
    ]);
    for (const site of geometry.junctionProps ?? []) {
        blockers.push({ point: [site.x, site.z], radius: junctionRadius(site) + roadGap });
    }
    const random = createSeededRandom(`${seed}:nature`);
    const sites: NatureSite<Model>[] = [];
    for (const category of NATURE_CATEGORIES) {
        const variants = models[category];
        if (!variants.length) continue;
        const { count: [min, max], scale: [minScale, maxScale] } = nature[category];
        const count = min + Math.floor(random() * (max - min + 1));
        for (let i = 0; i < count; i++) {
            const model = variants[Math.floor(random() * variants.length)];
            const scale = TILE_SIZE * (minScale + random() * (maxScale - minScale));
            const yaw = random() * Math.PI * 2;
            const radius = model.radius * scale;
            const extent = TILE_SIZE * (0.5 - gap.tileEdge) - radius;
            if (extent <= 0) continue;
            for (let attempt = 0; attempt < 18; attempt++) {
                const x = (random() * 2 - 1) * extent;
                const z = (random() * 2 - 1) * extent;
                if (!bundle.fieldPolygons.some(({ polygon }) => signedDistanceToPolygon(x, z, polygon) >= radius)) continue;
                if (roads.some(polygon => signedDistanceToPolygon(x, z, polygon) > -radius - roadGap)) continue;
                if (cities.some(polygon => signedDistanceToPolygon(x, z, polygon) > -radius - cityGap)) continue;
                if (monastery && (monastery.footprint
                    ? signedDistanceToPolygon(x, z, monastery.footprint) > -radius - monasteryGap
                    : Math.hypot(x, z) < radius + (monastery.radius ?? monastery.size / 2) + monasteryGap)) continue;
                if (blockers.some(({ point: [px, pz], radius: clearance }) =>
                    Math.hypot(x - px, z - pz) < clearance + radius)) continue;
                if (sites.some(site => Math.hypot(x - site.x, z - site.z) < site.radius + radius + TILE_SIZE * 0.01)) continue;
                sites.push({ model, category, x, z, yaw, scale, radius });
                break;
            }
        }
    }
    return sites;
}
