/** Данные визуального слоя стен из общего набора завершённых городов. */
import type { RegionManager } from '@fiefdom/shared/game/regionManager';
import type { PlacedTile } from '@fiefdom/shared/game/types';
import type { CityWallModel } from '@/geometry/city/walls/cityWalls';
import { GEOMETRY_PARAMS } from '@/geometry/config/loadedGeometryParams';
import { BOARD_MESH_PARAMS } from '@/renderer3d/board/boardRenderSettings';
import { getBoardCities } from '../boardCities';

/** Параметры стен из geometryParams.json (секция walls) */
export const WALL_PARAMS = GEOMETRY_PARAMS.walls;

/** Высота поверхности города: от неё вверх растёт стена (меш стены построен от нуля) */
export const WALL_BASE_Y: number = BOARD_MESH_PARAMS.baseHeight + BOARD_MESH_PARAMS.heights.city;

export interface BoardCityWall {
  /** Корень региона в RegionManager: по нему слой находит анимацию завершения */
  readonly rootKey: string;
  readonly model: CityWallModel;
}

export function getBoardCityWalls(
  board: ReadonlyMap<string, PlacedTile>,
  regionManager: RegionManager,
): readonly BoardCityWall[] {
  return getBoardCities(board, regionManager).walls;
}
