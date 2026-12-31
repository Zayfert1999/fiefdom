// Типы тайлов и состояния, общие для правил игры, сохранений и сетевых снимков.
import type { FeatureGeometry } from '../geometry/types';
import type { UnitInventory } from './unitInventory';
import type { ScoreBreakdown } from './scoreCategories';
/** Индекс порта на периметре тайла (0-11) */
export type Port = number;

/** Направление соседа: 0=верх, 1=право, 2=низ, 3=лево */
export type Dir = 0 | 1 | 2 | 3;

export type FeatureType = 'road' | 'city' | 'monastery' | 'field';
/** Сад участвует в правилах регионов, сохраняя физические порты тайла. */
export type RegionType = FeatureType | 'garden';
export const GARDEN_REGION_ID = 'garden';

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

/** Сад в каталоге. Локальный центр общий для модели и игрового региона. */
export interface TileGarden {
  readonly position: Spot;
  readonly rotation: number;
}

/** Шаблон каталога с числом физических тайлов этого типа. */
export interface TileDefinition {
  readonly id: string;
  readonly quantity: number;
  readonly garden?: TileGarden;
  readonly features: TileFeature[];
}

/** Физический тайл партии с зерном, назначенным при создании колоды. */
export interface TileInstance {
  id: string;
  readonly geometrySeed: string;
  features: TileFeature[];
  /** Центр модели из каталога, доступный как игровая цель при включённых садах. */
  readonly gardenCenter?: Spot;
}

// ПРОФИЛЬ ИГРОКА (мета-данные, не меняются в игре)
export interface PlayerProfile {
  id: string;
  name: string;
  color: string;
}

// ИГРОВОЕ СОСТОЯНИЕ (меняется в течение игры)
export interface PlayerGameState {
  inventory: UnitInventory;
  pointsByCategory: ScoreBreakdown;
  score: number;
}

// ПОЛНЫЙ ИГРОК (композиция профиля и игрового состояния)
export type Player = PlayerProfile & PlayerGameState;

export interface UnitPlacement {
  playerId: string;
  featureId: string;
  color: string;
  x: number;
  y: number;
  isTemporary?: boolean; // Временная фигурка (редактируется)
}

/** ID размещения уникален в пределах тайла и сохраняется в снимках. */
export interface PlacedUnit extends UnitPlacement {
  readonly id: string;
  readonly unitType: string;
}

export interface PlacedTile {
  templateId: string;
  readonly geometrySeed?: string;
  x: number;
  y: number;
  rotation: 0 | 90 | 180 | 270;
  features: TileFeature[];
  derivedPorts: FeatureType[];
  readonly gardenCenter?: Spot;
  readonly units?: readonly PlacedUnit[];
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
