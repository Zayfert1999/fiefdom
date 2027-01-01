// 🏘 ЗАСТРОЙКА ГОРОДОВ ДОСКИ: РЕГИОН → РАСКЛАДКА → МЕШ (с кэшем)
// Чистый модуль. Связывает cityRegions (контур, замкнутость, ворота),
// townGeometry (площадь, улицы, дома) и townMesh (буферы). Устроен так же, как cityWalls.ts.
//
// Застройка, декор площадей и подсветка используют одну раскладку, в том числе в городе без домов.
import { createSeededRandom } from '@fiefdom/shared/prng/seedRandom';
import { decorRadius, decorWorldScale, wells, type DecorSizes } from '../../tile/decorBounds';
import type { CityRegion } from '../cityRegions';
import { layoutCityTown, type TownLayout } from './townGeometry';
import { buildTownMeshes, type TownMeshes } from './townMesh';
import { resolveSquareProp, townParamsKey, type TownParams } from './townParams';
import { cityBoundaryKey } from '../walls/wallLayout';
import type { WallParams } from '../walls/wallParams';

/** Центры уже мировые. Отдельное зерно не сдвигает последовательность улиц и домов. */
export function townCenterProps(squares: TownLayout['squares'], seed: string, params: TownParams['centerProps'],
    sizes: DecorSizes) {
    return squares.flatMap(({ x, z, radius, kind: squareKind }, index) => {
        const prop = resolveSquareProp(radius, params, squareKind);
        if (!prop) return [];
        const kind = prop === 'well'
            ? wells[Math.floor(createSeededRandom(`${seed}|square|${index}`)() * wells.length)]
            : prop;
        const worldScale = decorWorldScale(kind, sizes);
        return decorRadius(kind, worldScale) <= radius ? [{ x, z, kind, worldScale }] : [];
    });
}

export interface CityTownModel {
    readonly squares: TownLayout['squares'];
    readonly centerProps: ReturnType<typeof townCenterProps>;
    /** Наименьший ключ фичи города */
    readonly id: string;
    /** Ключи фич `col,row:featureId` (формат RegionManager) */
    readonly featureKeys: readonly string[];
    readonly signature: string;
    /** Площадь и улицы одним мешем, дома — частями роста; y отсчитывается от поверхности города */
    readonly meshes: TownMeshes;
    readonly wave: TownLayout['wave'];
    readonly stats: {
        readonly squares: number;
        readonly streets: number;
        readonly houses: number;
    };
    /** Что не удалось разложить (для консоли и песочницы) */
    readonly warnings: readonly string[];
}

/** Кэш моделей: при постановке тайла перестраиваются только изменившиеся города */
export class CityTownCache {
    private readonly entries = new Map<string, CityTownModel | null>();

    has(key: string): boolean {
        return this.entries.has(key);
    }

    get(key: string): CityTownModel | null | undefined {
        return this.entries.get(key);
    }

    set(key: string, value: CityTownModel | null): void {
        this.entries.set(key, value);
    }

    /** Забывает всё, чего нет в списке (город исчез или изменился) */
    retain(keys: ReadonlySet<string>): void {
        for (const key of this.entries.keys()) if (!keys.has(key)) this.entries.delete(key);
    }

    get size(): number {
        return this.entries.size;
    }
}

/**
 * Модели застройки для всех замкнутых городов доски. Порядок детерминирован (по id).
 * Выключенная застройка (`params.enabled === false`) даёт пустой список.
 */
export function buildCityTownModels(
    regions: readonly CityRegion[],
    params: TownParams,
    bucketCount: number,
    walls: WallParams,
    decor: DecorSizes,
    cache?: CityTownCache,
): CityTownModel[] {
    if (!params.enabled) {
        cache?.retain(new Set());
        return [];
    }

    const paramsKey = `${townParamsKey(params)}|${cityBoundaryKey(walls)}|${bucketCount}|${decor.wellDiameter}|${decor.fountainDiameter}`;
    const used = new Set<string>();
    const result: CityTownModel[] = [];

    for (const region of regions) {
        if (!region.closed) continue;

        const key = `${region.geometrySignature}|${paramsKey}`;
        used.add(key);

        let model = cache?.get(key);
        if (model === undefined) {
            const layout = layoutCityTown(region, params, walls);
            const meshes = buildTownMeshes(layout, params, bucketCount);
            model = meshes || layout.wave
                ? {
                    id: region.id,
                    featureKeys: region.featureKeys,
                    signature: region.geometrySignature,
                    meshes: meshes ?? { roads: null, buckets: [] },
                    squares: layout.squares,
                    centerProps: townCenterProps(layout.squares, `${region.layoutSeed}|${params.seed}`, params.centerProps, decor),
                    wave: layout.wave,
                    stats: {
                        squares: layout.squares.length,
                        streets: layout.streets.length,
                        houses: layout.houses.length,
                    },
                    warnings: layout.warnings,
                }
                : null;
            cache?.set(key, model);
        }
        if (model) result.push(model);
    }

    cache?.retain(used);
    return result;
}
