/** Геометрические споты для доступных по общим правилам фич тайла. */
// packages/client/src/renderer3d/props/meeple/spotUtils.ts
// 📍 СПОТЫ МИПЛОВ НА ИГРОВЫХ ФИЧАХ И МОНАСТЫРЕ
// Слой выбора и камера используют одни доступные споты размещённого тайла.
// Позиция мипла берётся из ПРОЦЕДУРНОЙ геометрии (bundle.spots: «полюс
// недоступности» города/поля, середина видимого участка дороги), поэтому
// фигурка всегда внутри своей фичи, даже после шума. Ручной meepleSpot из
// данных — запасной вариант, если геометрия фичи не построилась.
//
// Координаты на выходе — локальные логические [-50, 50] (центр тайла в 0,
// поворот не применён).
import { getPlacedUnits } from '@fiefdom/shared/game/placedUnits';
import { GARDEN_REGION_ID, type RegionType, type PlacedTile, type Player, type TileFeature } from '@fiefdom/shared/game/types';
import type { RegionManager } from '@fiefdom/shared/game/regionManager';
import { checkUnitPlacement } from '@fiefdom/shared/game/moveActions';
import { getUnitCount } from '@fiefdom/shared/game/unitInventory';
import type { UnitTypeId } from '@fiefdom/shared/game/unitRegistry';
import { getTileDefinition } from '@fiefdom/shared/content/tileData';
import { getBundle } from '@/assets/tileGeometry';
import type { TileBundle } from '@/geometry/tile/tileMesh';
import type { UnitActionDraft } from '@/state/types';
import { matchesPlacementChoice } from '@/state/unitActionSelectors';
import { featureSurface, localToWorld, surfaceTopY, type LocalPoint } from '../../board/boardMath';
import { BOARD_MESH_PARAMS } from '@/renderer3d/board/boardRenderSettings';

export function resolveMeeplePlacement(
  bundle: TileBundle | null,
  featureId: string,
  type: RegionType,
  fallback: LocalPoint | undefined
): { local: LocalPoint; surfaceY: number } | null {
  // Здания могут быть смещены от центра тайла. Подсветка и фигурка берут одну опору модели.
  const site = bundle?.mesh.modelSites?.find(site =>
    (site.kind === 'monastery' || site.kind === 'garden') && site.kind === type && site.id === featureId);
  if (site) return { local: { x: site.x, y: site.z }, surfaceY: site.y };

  const computed = bundle?.spots.get(featureId)?.meeple;
  // Ручная точка поля может оказаться под садом, если свободный контур пуст.
  if (!computed && type === 'field' && bundle?.geometry.garden) return null;
  const local = computed ? { x: computed[0], y: computed[1] } : fallback;
  return local ? { local, surfaceY: surfaceTopY(BOARD_MESH_PARAMS, featureSurface(type === 'garden' ? 'field' : type)) } : null;
}

export function availableUnitSpots(tile: PlacedTile, regions: RegionManager, player: Player, unitType: UnitTypeId) {
  const units = getPlacedUnits(tile);
  if (units.some(unit => !unit.isTemporary) || getUnitCount(player.inventory, unitType) === 0) return [];
  const features = getTileDefinition(tile.templateId)?.features ?? tile.features;
  const targets = tile.gardenCenter
    ? [...features, { id: GARDEN_REGION_ID, type: 'garden' as const }]
    : features;
  const bundle = getBundle(tile.templateId, tile.geometrySeed);
  const tileKey = `${tile.x},${tile.y}`;
  return targets.flatMap(feature => {
    const action = { type: 'placeUnit', unitType, featureId: feature.id } as const;
    if (units.some(unit => unit.featureId === feature.id) || !checkUnitPlacement(player, regions, tileKey, tile, action).ok) return [];
    const placement = resolveMeeplePlacement(bundle, feature.id, feature.type,
      feature.type === 'garden' ? tile.gardenCenter : feature.meepleSpot);
    if (!placement) return [];
    return [{
      feature,
      ...placement,
      world: localToWorld(tile.x, tile.y, tile.rotation, placement.local),
    }];
  });
}

export function draftPlacementSpots(tile: PlacedTile, regions: RegionManager, player: Player, draft: UnitActionDraft) {
  const targets = new Map<UnitTypeId, Set<string>>();
  for (const action of draft.actions) {
    if (action.type !== 'placeUnit' || !matchesPlacementChoice(draft, action)) continue;
    const features = targets.get(action.unitType) ?? new Set<string>();
    features.add(action.featureId);
    targets.set(action.unitType, features);
  }
  return [...targets].flatMap(([unitType, features]) =>
    availableUnitSpots(tile, regions, player, unitType)
      .filter(({ feature }) => features.has(feature.id))
      .map(spot => ({ ...spot, unitType })));
}

/** Фича тайла по id */
export const findFeature = (features: readonly TileFeature[], featureId: string): TileFeature | undefined =>
  features.find((feature) => feature.id === featureId);
