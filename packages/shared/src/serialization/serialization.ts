/** Форматы снимков регионов и игровой доски на границе клиента и сервера. */
import type { ExpansionRef } from '../content/types';
import type { Player, PlacedTile, TileInstance, FeatureType } from '../game/types';

// 🌟 Сериализованный RegionManager
export interface SerializedRegionManager {
  parent: Record<string, string>;
  metadata: Record<string, SerializedRegionMetadata>;
}

export interface SerializedRegionMetadata {
  type: FeatureType;
  owners: string[];              // Set → Array
  segments: number;
  hasShield: boolean;
  featureKeys: string[];         // Set → Array
  meepleCounts: Record<string, number>;  // Map → Record
  isComplete: boolean;
  points: number;
}

// 🌟 Сериализованное состояние игры
export interface SerializedGameState {
  board: Record<string, PlacedTile>;
  regionManager: SerializedRegionManager;
  players: Player[];
  expansions: ExpansionRef[];
  currentTurn: number;
  phase: string;
  drawnTile: TileInstance | null;
  totalTiles: number;
  /** Сколько тайлов осталось в колоде (число публично, сама колода — нет) */
  deckCount: number;
  lastPlacedTiles: Record<string, { x: number; y: number; color: string }>;
}