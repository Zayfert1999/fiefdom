/** Собирает начальную доску, колоду и игроков до запуска локального или сетевого цикла. */
import { resolveGameContent } from '../content/resolveGameContent';
import type { ResolvedGameContent } from '../content/types';
import { createDeck, takeStartTile, type GeometrySeedDeriver } from './deck';
import type { GameConfig } from './gameConfig';
import { RegionManager } from './regionManager';
import { applyTileToBoardAndRM } from './tileUtils';
import type { PlacedTile, Player, PlayerProfile, TileInstance } from './types';

export interface InitializeGameOptions {
  config: GameConfig;
  players: readonly PlayerProfile[];
  seed: string;
  deriveGeometrySeed: GeometrySeedDeriver;
}

export interface InitialGameState {
  content: ResolvedGameContent;
  board: Map<string, PlacedTile>;
  regionManager: RegionManager;
  players: Player[];
  deck: TileInstance[];
  totalTiles: number;
  currentTurn: number;
  drawnTile: null;
}

export function initializeGame(options: InitializeGameOptions): InitialGameState {
  const content = resolveGameContent(options.config);
  const fullDeck = createDeck(content.tiles, options.seed, options.deriveGeometrySeed);
  const { startTile, deck } = takeStartTile(fullDeck, content.startTileId);
  const { newBoard, newRM } = applyTileToBoardAndRM(new Map(), new RegionManager(), startTile, 0, 0, 0);

  return {
    content,
    board: newBoard,
    regionManager: newRM,
    players: options.players.map(({ id, name, color }) => ({
      id, name, color,
      meepleCount: content.pieces.meeple,
      score: 0,
      pointsByCategory: { road: 0, city: 0, field: 0, monastery: 0 },
    })),
    deck,
    totalTiles: fullDeck.length,
    currentTurn: 0,
    drawnTile: null,
  };
}
