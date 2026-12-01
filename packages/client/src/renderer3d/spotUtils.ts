// packages/client/src/renderer3d/spotUtils.ts
// ============================================
// 📍 СПОТЫ МИПЛОВ
// ============================================
// Позиция мипла берётся из ПРОЦЕДУРНОЙ геометрии (bundle.spots: «полюс
// недоступности» города/поля, середина видимого участка дороги), поэтому
// фигурка всегда внутри своей фичи, даже после шума. Ручной meepleSpot из
// данных — запасной вариант, если геометрия фичи не построилась.
//
// Координаты на выходе — локальные логические [-50, 50] (центр тайла в 0,
// поворот не применён).
// ============================================
import type { FeatureType, TileFeature } from '@fiefdom/shared/core/types';
import { sampleMeshHeight, type TileBundle } from '@/core/geometry/tileMesh';
import type { TileLocation } from '@/core/geometry/monasteryGround';
import { featureSurface, surfaceTopY, type LocalPoint } from './boardMath';
import { BOARD_MESH_PARAMS, getPlacedMesh } from './tileBundles';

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
  bundle: TileBundle | null, featureId: string, type: FeatureType, local: LocalPoint, tile: TileLocation,
): number {
  const flat = surfaceTopY(BOARD_MESH_PARAMS, featureSurface(type));
  if (!bundle?.geometry.monastery) return flat;

  if (type === 'monastery') {
    return getPlacedMesh(bundle, tile).modelSites?.find(site => site.group.featureId === featureId)?.y ?? flat;
  }
  if (type === 'road' && bundle.geometry.monastery.roadId === featureId) {
    // Берём высоту с поверхности подъездной дороги, чтобы мипл стоял на её склоне.
    return sampleMeshHeight(getPlacedMesh(bundle, tile), local.x, local.y) ?? flat;
  }
  return flat;
}

/** Фича тайла по id */
export const findFeature = (features: readonly TileFeature[], featureId: string): TileFeature | undefined =>
  features.find((feature) => feature.id === featureId);
