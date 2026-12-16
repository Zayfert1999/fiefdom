/** Геометрические споты для доступных по общим правилам фич тайла. */
// packages/client/src/renderer3d/props/meeple/spotUtils.ts
// ============================================
// 📍 СПОТЫ МИПЛОВ НА ИГРОВЫХ ФИЧАХ И МОНАСТЫРЕ
// Слой выбора и камера используют одни доступные споты размещённого тайла.
// ============================================
// Позиция мипла берётся из ПРОЦЕДУРНОЙ геометрии (bundle.spots: «полюс
// недоступности» города/поля, середина видимого участка дороги), поэтому
// фигурка всегда внутри своей фичи, даже после шума. Ручной meepleSpot из
// данных — запасной вариант, если геометрия фичи не построилась.
//
// Координаты на выходе — локальные логические [-50, 50] (центр тайла в 0,
// поворот не применён).
// ============================================
import type { FeatureType, PlacedTile, TileFeature } from '@fiefdom/shared/game/types';
import type { RegionManager } from '@fiefdom/shared/game/regionManager';
import { getTileDefinition } from '@fiefdom/shared/content/tileData';
import { getBundle } from '@/assets/tileGeometry';
import type { TileBundle } from '@/geometry/tile/tileMesh';
import { featureSurface, localToWorld, surfaceTopY, type LocalPoint } from '../../board/boardMath';
import { BOARD_MESH_PARAMS } from '@/renderer3d/board/boardRenderSettings';

export function resolveMeepleSpot(
  bundle: TileBundle | null,
  featureId: string,
  fallback: LocalPoint | undefined
): LocalPoint | null {
  const computed = bundle?.spots.get(featureId)?.meeple;
  if (computed) return { x: computed[0], y: computed[1] };
  return fallback ?? null;
}

export function meepleSurfaceY(
  bundle: TileBundle | null, featureId: string, type: FeatureType,
): number {
  const flat = surfaceTopY(BOARD_MESH_PARAMS, featureSurface(type));
  if (type === 'monastery') {
    // Мипл привязан к той же фиксированной высоте, что и модель.
    return bundle?.mesh.modelSites?.find(site => site.kind === 'monastery' && site.group.featureId === featureId)?.y ?? flat;
  }
  return flat;
}

export function availableMeepleSpots(tile: PlacedTile, regions: RegionManager) {
  if (tile.meeple && !tile.meeple.isTemporary) return [];
  const features = getTileDefinition(tile.templateId)?.features ?? tile.features;
  const bundle = getBundle(tile.templateId, tile.geometrySeed);
  return features.flatMap(feature => {
    const key = `${tile.x},${tile.y}:${feature.id}`;
    if (!regions.canPlaceMeeple(key) || tile.meeple?.featureId === feature.id) return [];
    const local = resolveMeepleSpot(bundle, feature.id, feature.meepleSpot);
    if (!local) return [];
    return [{
      feature,
      local,
      world: localToWorld(tile.x, tile.y, tile.rotation, local),
      surfaceY: meepleSurfaceY(bundle, feature.id, feature.type),
    }];
  });
}

/** Фича тайла по id */
export const findFeature = (features: readonly TileFeature[], featureId: string): TileFeature | undefined =>
  features.find((feature) => feature.id === featureId);
