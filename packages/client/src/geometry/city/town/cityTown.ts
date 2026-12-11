// packages/client/src/geometry/city/town/cityTown.ts
// ============================================
// 🏘 ЗАСТРОЙКА ГОРОДОВ ДОСКИ: РЕГИОН → РАСКЛАДКА → МЕШ (с кэшем)
// ============================================
// Чистый модуль. Связывает cityRegions (контур, замкнутость, ворота),
// townGeometry (площадь, улицы, дома) и townMesh (буферы). Устроен так же, как cityWalls.ts.
//
// Застройка и подсветка используют одну раскладку, в том числе в городе без домов.
// ============================================
import type { CityRegion } from '../cityRegions';
import { layoutCityTown, type TownLayout } from './townGeometry';
import { buildTownMeshes, type TownMeshes } from './townMesh';
import { townParamsKey, type TownParams } from './townParams';
import { cityBoundaryKey } from '../walls/wallLayout';
import { DEFAULT_WALL_PARAMS, type WallParams } from '../walls/wallParams';

export interface CityTownModel {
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
    cache?: CityTownCache,
    walls: WallParams = DEFAULT_WALL_PARAMS,
): CityTownModel[] {
    if (!params.enabled) {
        cache?.retain(new Set());
        return [];
    }

    const paramsKey = `${townParamsKey(params)}|${cityBoundaryKey(walls)}|${bucketCount}`;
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
