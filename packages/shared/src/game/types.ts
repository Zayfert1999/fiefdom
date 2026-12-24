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
  /** Максимальное отклонение контура города от хорды по внешней нормали. */
  depth?: number;
  hasShield?: boolean;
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

/** Шаблон каталога с числом физических тайлов этого типа. */
export interface TileDefinition {
  readonly id: string;
  readonly quantity: number;
  readonly features: TileFeature[];
}

/** Физический тайл партии с зерном, назначенным при создании колоды. */
export interface TileInstance {
  id: string;
  readonly geometrySeed: string;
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
  tile: TileInstance;
  x: number;
  y: number;
  rotation: 0 | 90 | 180 | 270;
  displayRotation: number;
  validRotations: (0 | 90 | 180 | 270)[];
  currentRotationIndex: number;
}
