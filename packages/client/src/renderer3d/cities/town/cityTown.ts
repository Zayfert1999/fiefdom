/** Данные визуального слоя застройки из общего набора завершённых городов. */
import type { RegionManager } from '@fiefdom/shared/game/regionManager';
import type { PlacedTile } from '@fiefdom/shared/game/types';
import type { CityTownModel } from '@/geometry/city/town/cityTown';
import { GEOMETRY_PARAMS } from '@/geometry/config/loadedGeometryParams';
import { BOARD_MESH_PARAMS } from '@/renderer3d/board/boardRenderSettings';
import { getBoardCities } from '../boardCities';

/** Параметры застройки из geometryParams.json (секция town) */
export const TOWN_PARAMS = GEOMETRY_PARAMS.town;

/** Высота поверхности города: от неё вверх растут дома (меш построен от нуля) */
export const TOWN_BASE_Y: number = BOARD_MESH_PARAMS.baseHeight + BOARD_MESH_PARAMS.heights.city;

export interface BoardCityTown {
  /** Корень региона в RegionManager: по нему слой находит анимацию завершения */
  readonly rootKey: string;
  readonly model: CityTownModel;
}

export function getBoardCityTowns(
  board: ReadonlyMap<string, PlacedTile>,
  regionManager: RegionManager,
): readonly BoardCityTown[] {
  return getBoardCities(board, regionManager).towns;
}
