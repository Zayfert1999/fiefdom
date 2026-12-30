/** Выбирает принимающую поверхность по месту установки фигуры. */
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import type { RegionType } from '@fiefdom/shared/game/types';
import type { FieldRegionMesh } from '@/geometry/terrain/fieldRegions';
import { tileYaw, type TileMeshData } from '@/geometry/tile/tileMesh';
import type { ContactSurface } from './contactProjection';

const fieldByFeature = new WeakMap<readonly FieldRegionMesh[], Map<string, TileMeshData>>();

export function fieldContactMesh(regions: readonly FieldRegionMesh[], featureKey: string) {
  let index = fieldByFeature.get(regions);
  if (!index) {
    index = new Map();
    for (const { featureKeys, mesh } of regions) for (const key of featureKeys) index.set(key, mesh);
    fieldByFeature.set(regions, index);
  }
  return index.get(featureKey);
}

export function unitContactSurface(
  mesh: TileMeshData | undefined, fieldMesh: TileMeshData | undefined,
  feature: string, type: RegionType, col: number, row: number, rotation: number,
): ContactSurface | null {
  if (type === 'field' && fieldMesh) {
    return { mesh: fieldMesh, x: 0, z: 0, yaw: 0, accepts: group => group.surface === 'field' };
  }
  if (!mesh || (type !== 'field' && type !== 'road' && type !== 'city')) return null;
  return {
    mesh, x: col * TILE_SIZE, z: row * TILE_SIZE, yaw: tileYaw(rotation),
    accepts: group => (group.surface === type && group.featureId === feature) ||
      (type === 'road' && group.surface === 'junction'),
  };
}
