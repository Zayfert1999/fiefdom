/** Готовит геометрию экземпляра тайла и передаёт зерно перекрёсткам для производственного кэша и аудита. */
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import type { TileGarden, TileFeature } from '@fiefdom/shared/game/types';
import type { Point } from '@fiefdom/shared/geometry/types';
import type { GeometryParams } from '../config/geometryParams';
import { generateFeatureGeometries } from './generators';
import type { CityDiagnostic } from './cities/cityDeformation';
import { modelWorldScale } from '../modelSizing';
import { processTileGeometry } from './geometryProcessor';
import type { RoadDiagnostic } from './roads/roadDeformation';
import type { ModelMetadata, TileGeometryResult } from './types';

/** Минимальные входные данные экземпляра, достаточные для геометрии. */
export interface TileGeometryInput {
    readonly id: string;
    readonly geometrySeed: string;
    readonly garden?: TileGarden;
    readonly features: readonly TileFeature[];
}

export interface TileGenerationOptions {
    readonly monasteryModel?: ModelMetadata;
    readonly gardenBounds?: ModelMetadata['bounds'];
    /** Включить шум (по умолчанию true) */
    readonly noiseEnabled?: boolean;
    readonly onRoadDiagnostic?: (id: string, diagnostic: RoadDiagnostic) => void;
    readonly onCityDiagnostic?: (diagnostic: CityDiagnostic) => void;
}

/** Проецирует габариты GLB с теми же масштабом и поворотом, что у модели сада. */
export function gardenPlacement(
    garden: TileGarden | undefined,
    placement: GeometryParams['garden'],
    bounds?: ModelMetadata['bounds'],
): TileGeometryResult['garden'] {
    if (!garden) return undefined;
    const { scale, groundLevel, flattenStrength, flattenFade } = placement;
    const worldScale = modelWorldScale(scale);
    const x = garden.position.x * TILE_SIZE / 100;
    const z = garden.position.y * TILE_SIZE / 100;
    // Для автономных расчётов без загрузчика используем штатные габариты основания.
    const minX = (bounds?.min[0] ?? -0.175) * worldScale;
    const maxX = (bounds?.max[0] ?? 0.175) * worldScale;
    const minZ = (bounds?.min[2] ?? -0.175) * worldScale;
    const maxZ = (bounds?.max[2] ?? 0.175) * worldScale;
    const angle = garden.rotation * Math.PI / 180;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const corners: Point[] = [[minX, minZ], [maxX, minZ], [maxX, maxZ], [minX, maxZ]];
    const footprint = corners.map(([u, v]): Point => [x + u * cos - v * sin, z + u * sin + v * cos]);
    return {
        groundLevel,
        flattenStrength,
        radius: Math.hypot(Math.max(-minX, maxX), Math.max(-minZ, maxZ)),
        footprint: [footprint],
        flattenFade,
        x,
        z,
        rotation: garden.rotation,
        worldScale,
    };
}

export function generateTileGeometry(tile: TileGeometryInput, params: GeometryParams, options: TileGenerationOptions = {}) {
    const run = () => {
        const { geometrySeed: seed } = tile;
        const { shapes, tessellation, noise, noiseByType, junction, spots } = params;
        // Геометрия всегда генерируется из портов; нарисованная вручную остаётся
        // запасной, только если генератор не смог построить форму
        const generated = generateFeatureGeometries(tile.features, { shapes, monasteryModel: options.monasteryModel });
        const features: readonly TileFeature[] = tile.features.map((feature) => {
            const geometry = generated.geometries.get(feature.id);
            return geometry ? { ...feature, geometry } : feature;
        });

        const result = processTileGeometry(features, {
            instanceSeed: seed,
            junctionProps: params.junctionProps,
            decor: params.decor,
            noiseSeed: (options.noiseEnabled ?? true) ? seed : undefined,
            noise,
            cityNoise: noiseByType.city,
            roadDeformation: noiseByType.road,
            roadCurbWidthRatio: params.roadCurbs.enabled ? params.roadCurbs.widthRatio : 0,
            tessellation,
            junction,
            roadShape: shapes.road,
            monasteryShape: shapes.monastery,
            monasteryModel: options.monasteryModel,
            garden: gardenPlacement(tile.garden, params.garden, options.gardenBounds),
            gardenWallWidth: params.walls.enabled ? params.walls.wall.width : 0,
            onRoadDiagnostic: options.onRoadDiagnostic,
            onCityDiagnostic: options.onCityDiagnostic,
        });

        return {
            seed,
            features,
            result,
            tessellation,
            spots,
            warnings: generated.warnings,
        };
    };

    return run();
}
