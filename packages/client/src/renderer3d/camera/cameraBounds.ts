/** Пространственные границы тайлов, завершённых регионов и панорамирования камеры. */
import { decorBounds, junctionModelScale, townModelScale } from '@/geometry/tile/decorBounds';
import { getPlacedUnits } from '@fiefdom/shared/game/placedUnits';
import { TILE_SIZE, WORLD_BOUNDS } from '@fiefdom/shared/game/constants';
import type { CompletedRegion } from '@fiefdom/shared/game/scoring';
import type { PlacedTile } from '@fiefdom/shared/game/types';
import { getBundle } from '@/assets/tileGeometry';
import { GEOMETRY_PARAMS } from '@/geometry/config/loadedGeometryParams';
import { BOARD_TOP_Y } from '../board/boardRenderSettings';
import { getTileModel } from '../tiles/tileModelRegistry';
import { cellToWorld, parseFeatureKey } from '../board/boardMath';
import { unitFrame } from '../props/meeple/meepleGeometry';
import { unionBounds, type BoardBounds } from './cameraFraming';

export const ground = tileBounds(0, 0);
export const world: BoardBounds = {
  minX: (WORLD_BOUNDS.minX - 0.5) * TILE_SIZE, maxX: (WORLD_BOUNDS.maxX + 0.5) * TILE_SIZE,
  minZ: (WORLD_BOUNDS.minY - 0.5) * TILE_SIZE, maxZ: (WORLD_BOUNDS.maxY + 0.5) * TILE_SIZE,
  height: BOARD_TOP_Y,
};

export function tileBounds(x: number, y: number, radius = 0.5, height = BOARD_TOP_Y): BoardBounds {
  const { x: cx, z: cz } = cellToWorld(x, y);
  const half = radius * TILE_SIZE;
  return { minX: cx - half, maxX: cx + half, minZ: cz - half, maxZ: cz + half, height };
}

export function tileHeight(templateId: string, seed?: string) {
  const sites = getBundle(templateId, seed)?.mesh.modelSites ?? [];
  return sites.reduce((height, site) => site.kind === 'monastery' || site.kind === 'garden'
    ? Math.max(height, site.y + getTileModel(site.kind).metadata.bounds.max[1] * site.worldScale)
    : Math.max(height, site.y + decorBounds[site.kind].max[1] * junctionModelScale(site.kind, site.size)), BOARD_TOP_Y);
}

function cityHeight() {
  const { walls, town } = GEOMETRY_PARAMS;
  const wallHeight = walls.enabled
    ? Math.max(walls.wall.height, walls.tower.height, walls.gate.height, walls.gate.towerHeight) +
      (walls.merlon.enabled ? walls.merlon.height : 0)
    : 0;
  const { houses } = town;
  const houseHeight = town.enabled ? (houses.wallHeightMax + houses.roofHeightMax) * houses.scale : 0;
  const decorHeight = town.enabled ? Math.max(...(['fountain', 'well_open', 'well_bucket', 'well_roof'] as const)
    .map(kind => decorBounds[kind].max[1] * townModelScale(kind))) : 0;
  return BOARD_TOP_Y + Math.max(wallHeight, houseHeight, decorHeight);
}

export function completionBounds(region: CompletedRegion, board: ReadonlyMap<string, PlacedTile>) {
  const top = region.type === 'city' ? cityHeight() : BOARD_TOP_Y;
  let bounds: BoardBounds | null = null;
  for (const key of region.featureKeys) {
    const cell = parseFeatureKey(key);
    if (!cell) continue;
    const { x, y } = cell;
    const tile = board.get(x + ',' + y);
    const neighborhood = region.type === 'monastery' || region.type === 'garden';
    const height = neighborhood && tile ? tileHeight(tile.templateId, tile.geometrySeed) : top;
    const radius = neighborhood && region.isComplete && region.reason !== 'recall' ? 1.5 : 0.5;
    bounds = unionBounds(bounds, tileBounds(x, y, radius, height));
  }
  return bounds;
}

export function boardBounds(board: ReadonlyMap<string, PlacedTile>) {
  let bounds: BoardBounds | null = null;
  const cityTop = cityHeight();
  let last: PlacedTile | undefined;
  for (const tile of board.values()) {
    last = tile;
    // Для перекрёстка нужны как минимум три отдельных дороги.
    const building = tile.gardenCenter || tile.features.some(feature => feature.type === 'monastery');
    const junction = tile.features.filter(feature => feature.type === 'road').length >= 3;
    const tileTop = building || junction ? tileHeight(tile.templateId, tile.geometrySeed) : BOARD_TOP_Y;
    const unitTop = getPlacedUnits(tile).reduce((top, unit) =>
      Math.max(top, BOARD_TOP_Y + unitFrame(unit.unitType).height), tileTop);
    const height = tile.features.reduce((top, feature) => {
      if (feature.type === 'city') return Math.max(top, cityTop);
      return top;
    }, unitTop);
    bounds = unionBounds(bounds, tileBounds(tile.x, tile.y, 0.5, height));
  }
  return { bounds: bounds ?? ground, last };
}

export function panningBounds(mapBounds: BoardBounds, available: ReadonlySet<string>): BoardBounds {
  // Две свободные клетки вокруг доски дают место для примерки и смещения
  // кадра от HUD. Сами допустимые клетки также входят в пределы панорамы.
  const margin = 2 * TILE_SIZE;
  let bounds = mapBounds;
  for (const key of available) {
    const [x, y] = key.split(',').map(Number);
    if (Number.isFinite(x) && Number.isFinite(y)) bounds = unionBounds(bounds, tileBounds(x, y));
  }
  return {
    minX: Math.max(world.minX, bounds.minX - margin), maxX: Math.min(world.maxX, bounds.maxX + margin),
    minZ: Math.max(world.minZ, bounds.minZ - margin), maxZ: Math.min(world.maxZ, bounds.maxZ + margin),
    height: bounds.height,
  };
}
