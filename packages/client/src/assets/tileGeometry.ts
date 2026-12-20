/** Общий доступ к геометрии экземпляров на доске и шаблонов для миниатюр. */
import { logger } from '@/utils/logger';
import { getTileDefinition } from '@fiefdom/shared/content/tileData';
import { clearTileBundleCache, getTileBundle } from '@/geometry/cache/geometryBundleCache';
import { GEOMETRY_PARAMS } from '@/geometry/config/loadedGeometryParams';
import type { TileBundle } from '@/geometry/tile/tileMesh';
import type { ModelMetadata } from '@/geometry/tile/types';

let monasteryModel: ModelMetadata | undefined;
const failed = new Set<string>();

/**
 * Адаптер GLB публикует габариты после загрузки модели. Ключ бандла уже
 * включает метаданные монастыря. Сбрасываем ошибки, чтобы повторный запрос
 * мог построить тайл по вновь загруженной модели.
 */
export function setMonasteryModelMetadata(metadata: ModelMetadata): void {
  monasteryModel = metadata;
  failed.clear();
}

/** Бандл неповёрнутого тайла с эффективным зерном его экземпляра. */
export function getBundle(templateId: string, geometrySeed: string | undefined): TileBundle | null {
  if (!geometrySeed) return null;
  const definition = getTileDefinition(templateId);
  if (!definition) return null;
  const tile = { ...definition, geometrySeed };
  const key = JSON.stringify([templateId, geometrySeed]);
  if (failed.has(key)) return null;

  try {
    const hasMonastery = definition.features.some(feature => feature.type === 'monastery');
    if (hasMonastery && !monasteryModel) throw new Error('Модель монастыря ещё не загружена');
    return getTileBundle(tile, GEOMETRY_PARAMS, hasMonastery ? monasteryModel : undefined);
  } catch (error) {
    // Ошибка одного экземпляра не прерывает отрисовку всей доски.
    failed.add(key);
    logger.error('assets', 'tile-geometry-error', 'Не удалось построить геометрию тайла', { error });
    return null;
  }
}

/** Каталог показывает шаблон с детерминированным зерном по его ID. */
export function getTemplateBundle(templateId: string): TileBundle | null {
  return getBundle(templateId, templateId);
}

/** Освобождает бандлы партии при выходе с доски. */
export function clearGameTileBundles(): void {
  failed.clear();
  clearTileBundleCache();
}
