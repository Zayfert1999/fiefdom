// packages/client/src/geometry/cache/geometryBundleCache.ts
// ============================================
// 🗄 КЭШ БАНДЛОВ ТАЙЛОВ
// ============================================
// Бандл (полигоны, эффективное зерно и данные меша) переиспользуется по шаблону, итоговому
// зерну и параметрам. Вместе с мешем кэшируется дорожная кладка. Поворот и клетка
// применяются к готовой геометрии.
// ============================================
import { generateTileGeometry, type TileGeometryInput } from '../tile/generateTileGeometry';
import { hashGeometryParams, resolveTileSeed, type GeometryParams } from '../config/geometryParams';
import { buildTileBundle, type TileBundle } from '../tile/tileMesh';
import type { ModelMetadata } from '../tile/types';
import { computeTileSpots, resolveSpotParams } from '../tile/spots';

const MAX_ENTRIES = 256;

const cache = new Map<string, TileBundle>();
let hits = 0;
let misses = 0;

export function tileBundleCacheKey(tile: TileGeometryInput, params: GeometryParams): string {
    return JSON.stringify([tile.id, resolveTileSeed(tile, params), hashGeometryParams(params, tile.id)]);
}

/** Бандл тайла из кэша или построенный заново */
export function getTileBundle(tile: TileGeometryInput, params: GeometryParams, monasteryModel?: ModelMetadata): TileBundle {
    // У тайла с моделью контур дороги зависит от GLB. Обычным тайлам
    // оставляем прежний ключ, даже если вызывающий передал реестр моделей.
    const model = tile.features.some(feature => feature.type === 'monastery') ? monasteryModel : undefined;
    const key = tileBundleCacheKey(tile, params) + (model ? `|${JSON.stringify(model)}` : '');

    const cached = cache.get(key);
    if (cached) {
        hits++;
        return cached;
    }

    misses++;
    const { seed, features, result, spots, shieldAnchor } = generateTileGeometry(tile, {
        geometryParams: params,
        monasteryModel: model,
    });
    const bundle = buildTileBundle(
        {
            tileId: tile.id,
            geometrySeed: seed,
            features,
            geometry: result,
            spots: computeTileSpots(features, result, resolveSpotParams(spots), { shieldAnchor }),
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
