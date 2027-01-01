// 🗄 КЭШ БАНДЛОВ ТАЙЛОВ
// Бандл (полигоны, эффективное зерно и данные меша) переиспользуется по шаблону, итоговому
// зерну и параметрам. Вместе с мешем кэшируется дорожная кладка. Поворот и клетка
// применяются к готовой геометрии.
import { generateTileGeometry, type TileGeometryInput } from '../tile/generateTileGeometry';
import { hashGeometryParams, type GeometryParams } from '../config/geometryParams';
import { GEOMETRY_PARAMS } from '../config/loadedGeometryParams';
import { buildTileBundle, type TileBundle } from '../tile/tileMesh';
import type { ModelMetadata } from '../tile/types';
import { computeTileSpots } from '../tile/spots';

const MAX_ENTRIES = 256;

const cache = new Map<string, TileBundle>();
let hits = 0;
let misses = 0;

// Кэшируем только собственный глубоко замороженный пресет. Копии редактора
// могут меняться без смены ссылки даже при замороженном верхнем уровне.
const releaseHash = import.meta.env.PROD ? hashGeometryParams(GEOMETRY_PARAMS, 'tile') : undefined;

export function tileBundleCacheKey(tile: TileGeometryInput, params: GeometryParams): string {
    const hash = params === GEOMETRY_PARAMS && releaseHash !== undefined ? releaseHash : hashGeometryParams(params, 'tile');
    const features = tile.features.map(({ id, depth, shieldSpot }) => [id, depth, shieldSpot?.x, shieldSpot?.y]);
    return JSON.stringify([tile.id, tile.geometrySeed, tile.garden, features, hash]);
}

/** Бандл тайла из кэша или построенный заново */
export function getTileBundle(
    tile: TileGeometryInput, params: GeometryParams, monasteryModel?: ModelMetadata,
    gardenBounds?: ModelMetadata['bounds'],
): TileBundle {
    // Добавляем габариты GLB к ключу только у тайлов с соответствующей моделью.
    const model = tile.features.some(feature => feature.type === 'monastery') ? monasteryModel : undefined;
    const bounds = tile.garden ? gardenBounds : undefined;
    const key = tileBundleCacheKey(tile, params) + (model || bounds ? `|${JSON.stringify([model, bounds])}` : '');

    const cached = cache.get(key);
    if (cached) {
        hits++;
        return cached;
    }

    misses++;
    const { seed, features, result } = generateTileGeometry(tile, params, {
        monasteryModel: model,
        gardenBounds: bounds,
    });
    const bundle = buildTileBundle(
        {
            tileId: tile.id,
            geometrySeed: seed,
            features,
            geometry: result,
            spots: computeTileSpots(features, result, params.spots),
        },
        params.mesh,
        { width: params.shapes.road.width, curbs: params.roadCurbs },
    );

    // Простое вытеснение самых старых записей
    if (cache.size >= MAX_ENTRIES) {
        const oldest = cache.keys().next().value;
        if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(key, bundle);
    return bundle;
}

export function clearTileBundleCache(): void {
    cache.clear();
    hits = 0;
    misses = 0;
}

export function tileBundleCacheStats(): { size: number; hits: number; misses: number } {
    return { size: cache.size, hits, misses };
}
