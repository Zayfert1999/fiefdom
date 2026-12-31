// Данные шаблонов, экземпляров и диагностических слоёв песочницы геометрии.
import type { TileDefinition, TileInstance } from '@fiefdom/shared/game/types';

export interface SandboxTileInstance extends TileInstance {
  readonly garden?: TileDefinition['garden'];
  readonly instanceIndex: number;
}

/** Вкладки правой части: тайл, галерея, 2D доска (режим `seams`), 3D доска */
export type SandboxViewMode = 'tile' | 'gallery' | 'seams' | 'board3d';

/** Слои визуализации одного тайла (вкладка «Тайл») */
export interface TileLayers {
  grid: boolean;
  axes: boolean;
  /** Ручные споты из данных */
  spots: boolean;
  /** Споты, вычисленные из геометрии */
  autoSpots: boolean;
  ports: boolean;
  geometry: boolean;
  /** Вершины тесселяции */
  vertices: boolean;
  roadDiagnostics: boolean;
}

export const DEFAULT_TILE_LAYERS: TileLayers = {
  grid: true,
  axes: true,
  spots: true,
  autoSpots: true,
  ports: true,
  geometry: true,
  vertices: false,
  roadDiagnostics: false,
};
