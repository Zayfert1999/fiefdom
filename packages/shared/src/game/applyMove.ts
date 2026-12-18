/** Атомарный ход базовой игры для локального режима и авторитетного сервера. */
import { toSvg } from '../utils/coordUtils';
import { settleRegions } from './applyRegions';
import type { RegionManager } from './regionManager';
import { findCompletedRegionsOnTile } from './scoring';
import { applyTileToBoardAndRM, isValidPlacement, rotateFeatures } from './tileUtils';
import type { PlacedTile, Player, TileInstance } from './types';

export interface MovePlacement {
  x: number;
  y: number;
  rotation: PlacedTile['rotation'];
}

interface TurnState {
  board: Map<string, PlacedTile>;
  regionManager: RegionManager;
  players: Player[];
  drawnTile: TileInstance | null;
  currentTurn: number;
}

export function applyMove(
  state: TurnState,
  playerId: string,
  { x, y, rotation }: MovePlacement,
  featureId: string | null
) {
  const player = state.players[state.currentTurn];
  const tile = state.drawnTile;
  if (player?.id !== playerId) return { ok: false, error: 'NOT_YOUR_TURN' } as const;
  if (!tile) return { ok: false, error: 'NO_TILE_DRAWN' } as const;
  if (![0, 90, 180, 270].includes(rotation)) return { ok: false, error: 'INVALID_PLACEMENT' } as const;
  const tileKey = `${x},${y}`;
  if (state.board.has(tileKey)) return { ok: false, error: 'CELL_OCCUPIED' } as const;
  if (!isValidPlacement(state.board, x, y, rotateFeatures(tile.features, rotation))) {
    return { ok: false, error: 'INVALID_PLACEMENT' } as const;
  }

  const spot = tile.features.find(feature => feature.id === featureId)?.meepleSpot;
  if (featureId !== null) {
    if (player.meepleCount <= 0) return { ok: false, error: 'NO_MEEPLES' } as const;
    if (!spot || !Number.isFinite(spot.x) || !Number.isFinite(spot.y)) {
      return { ok: false, error: 'FEATURE_NOT_FOUND' } as const;
    }
  }

  // Новая фича может соединять два региона. Запрет проверяется на результирующем
  // корне DSU, поэтому отклонение мипла оставляет исходную доску и регионы целыми.
  const { newBoard, newRM } = applyTileToBoardAndRM(state.board, state.regionManager, tile, x, y, rotation);
  const placedTile = newBoard.get(tileKey)!;
  let players = state.players;
  if (featureId !== null && spot) {
    const key = `${tileKey}:${featureId}`;
    if (!newRM.canPlaceMeeple(key)) {
      return { ok: false, error: 'FEATURE_OCCUPIED' } as const;
    }
    placedTile.meeple = { playerId, featureId, color: player.color, x: toSvg(spot.x), y: toSvg(spot.y) };
    newRM.addMeeple(key, playerId);
    newRM.addOwner(key, playerId);
    players = [...players];
    players[state.currentTurn] = { ...player, meepleCount: player.meepleCount - 1 };
  }

  const completed = findCompletedRegionsOnTile(newBoard, newRM, placedTile);
  const settled = settleRegions(newBoard, newRM, players, completed);
  return { ok: true, board: newBoard, regionManager: newRM, placedTile, ...settled } as const;
}
