/** Собирает завершённые города один раз для стен, застройки и золотистой волны. */
import { logger } from '@/utils/logger';
import { RENDER_PARAMS } from '../config/renderParams';
import type { RegionManager } from '@fiefdom/shared/game/regionManager';
import type { PlacedTile } from '@fiefdom/shared/game/types';
import { geometryTileId } from '@/geometry/cache/bundleToken';
import { buildCityRegions, getCityRefs, type CityRegionTile } from '@/geometry/city/cityRegions';
import { buildCityWallModels, CityWallCache, type CityWallModel } from '@/geometry/city/walls/cityWalls';
import { buildCityTownModels, CityTownCache, type CityTownModel } from '@/geometry/city/town/cityTown';
import { GEOMETRY_PARAMS } from '@/geometry/config/loadedGeometryParams';
import { getBundle } from '@/assets/tileGeometry';

type Board = ReadonlyMap<string, PlacedTile>;
interface CityModels {
  walls: readonly { rootKey: string; model: CityWallModel }[];
  towns: readonly { rootKey: string; model: CityTownModel }[];
}
let games = new WeakMap<RegionManager, WeakMap<Board, CityModels>>();
const wallCache = new CityWallCache();
const townCache = new CityTownCache();

export function clearBoardCities(): void {
  games = new WeakMap();
  wallCache.retain(new Set());
  townCache.retain(new Set());
}

export function getBoardCities(board: Board, manager: RegionManager): CityModels {
  let boards = games.get(manager);
  if (!boards) {
    boards = new WeakMap();
    games.set(manager, boards);
  }
  const cached = boards.get(board);
  if (cached) return cached;

  const complete = new Set<string>();
  const tiles: CityRegionTile[] = [];
  for (const tile of board.values()) {
    const bundle = getBundle(tile.templateId, tile.geometrySeed);
    if (!bundle) continue;
    const refs = getCityRefs(bundle);
    const key = `${tile.x},${tile.y}`;
    const cities = refs.cities.filter(city => {
      const featureKey = `${key}:${city.featureId}`;
      const meta = manager.getMetadata(featureKey);
      if (!meta?.isComplete || meta.type !== 'city') return false;
      complete.add(featureKey);
      return true;
    });
    if (cities.length) tiles.push({
      key, col: tile.x, row: tile.y, rotation: tile.rotation, cities, roadEnds: refs.roadEnds,
      tileId: geometryTileId(tile.templateId, bundle),
      geometrySeed: bundle.geometrySeed,
    });
  }
  // В конце партии менеджер начисляет очки также открытым городам,
  // поэтому модель получает только город без открытых геометрических швов.
  const regions = buildCityRegions(tiles, complete).filter(region => region.closed);
  const { walls, town, decor } = GEOMETRY_PARAMS;
  const assignRoot = <T extends CityWallModel | CityTownModel>(model: T) => {
    if (model.warnings.length) logger.warn('renderer', 'city-model-warnings', 'Построение модели города завершилось с предупреждениями', {
      fields: { count: model.warnings.length },
    });
    return { rootKey: manager.find(model.featureKeys[0]) ?? model.id, model };
  };
  const models = {
    walls: buildCityWallModels(regions, walls, wallCache).map(assignRoot),
    towns: buildCityTownModels(regions, town.enabled ? town : { ...town, enabled: true }, RENDER_PARAMS.effects.completion.city.town.buckets,
      walls, decor, townCache).map(assignRoot),
  };
  boards.set(board, models);
  return models;
}
