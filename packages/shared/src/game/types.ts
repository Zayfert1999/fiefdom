// packages/shared/src/game/types.ts
// Типы тайлов и состояния, общие для правил игры, сохранений и сетевых снимков.
import type { FeatureGeometry } from '../geometry/types';
/** Индекс порта на периметре тайла (0-11) */
export type Port = number;

/** Направление соседа: 0=верх, 1=право, 2=низ, 3=лево */
export type Dir = 0 | 1 | 2 | 3;

export type FeatureType = 'road' | 'city' | 'monastery' | 'field';

export interface Spot {
  x: number;
  y: number;
}

export interface TileFeature {
  id: string;
  type: FeatureType;
  shieldSpot?: Spot;
  ports: Port[];
  meepleSpot: Spot;
  adjacentCities?: string[];
  /**
   * Только в рантайме: форму фичи строит генератор из портов и подставляет сюда.
   * В base.json геометрии нет.
   */
  geometry?: FeatureGeometry;
}

export interface Tile {
  id: string;
  /** Зерно экземпляра из колоды. Отсутствует у шаблонов и в старых сохранениях. */
  readonly geometrySeed?: string;
  quantity: number;
  features: TileFeature[];
}

// ПРОФИЛЬ ИГРОКА (мета-данные, не меняются в игре)
export interface PlayerProfile {
  id: string;
  name: string;
  color: string;
}

// ИГРОВОЕ СОСТОЯНИЕ (меняется в течение игры)
export interface PlayerGameState {
  meepleCount: number;
  pointsByCategory: {
    road: number;
    city: number;
    field: number;
    monastery: number;
  };
  score: number;
}

// ПОЛНЫЙ ИГРОК (композиция профиля и игрового состояния)
export type Player = PlayerProfile & PlayerGameState;

export interface PlacedMeeple {
  playerId: string;
  featureId: string;
  color: string;
  x: number;
  y: number;
  isTemporary?: boolean; // Временный мипл (редактируется)
}

export interface PlacedTile {
  templateId: string;
  readonly geometrySeed?: string;
  x: number;
  y: number;
  rotation: 0 | 90 | 180 | 270;
  features: TileFeature[];
  derivedPorts: FeatureType[];
  meeple?: PlacedMeeple;
}

// Превью тайла
export interface PreviewTile {
  tile: Tile;
  x: number;
  y: number;
  rotation: 0 | 90 | 180 | 270;
  displayRotation: number;
  validRotations: (0 | 90 | 180 | 270)[];
  currentRotationIndex: number;
}
