// packages/client/src/renderer3d/props/meeple/spotUtils.ts
// ============================================
// 📍 СПОТЫ МИПЛОВ НА ИГРОВЫХ ФИЧАХ И МОНАСТЫРЕ
// ============================================
// Позиция мипла берётся из ПРОЦЕДУРНОЙ геометрии (bundle.spots: «полюс
// недоступности» города/поля, середина видимого участка дороги), поэтому
// фигурка всегда внутри своей фичи, даже после шума. Ручной meepleSpot из
// данных — запасной вариант, если геометрия фичи не построилась.
//
// Координаты на выходе — локальные логические [-50, 50] (центр тайла в 0,
// поворот не применён).
// ============================================
import type { FeatureType, TileFeature } from '@fiefdom/shared/game/types';
import type { TileBundle } from '@/geometry/tile/tileMesh';
import { featureSurface, surfaceTopY, type LocalPoint } from '../../board/boardMath';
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

/** Фича тайла по id */
export const findFeature = (features: readonly TileFeature[], featureId: string): TileFeature | undefined =>
  features.find((feature) => feature.id === featureId);
