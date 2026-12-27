/** Доступ к действиям текущего хода и предварительная стоимость отзыва. */
import { getPlacedUnits } from '@fiefdom/shared/game/placedUnits';
import { buildCompletedRegion } from '@fiefdom/shared/game/scoring';
import type { GameStore } from './useGameStore';
import type { UnitActionSelection } from './types';

export function ownsTurn(state: GameStore): boolean {
  return state.roomId === null || (state.isConnected && !state.isReconnecting &&
    state.players[state.currentTurn]?.id === state.playerId);
}

export function activeUnitDraft(state: GameStore) {
  return state.phase === 'unitAction' && ownsTurn(state) ? state.unitActionDraft : null;
}

export function recallPoints(state: GameStore, action: Extract<UnitActionSelection, { type: 'recallUnit' }>) {
  const unit = getPlacedUnits(state.board.get(action.tileKey)).find(unit => unit.id === action.unitId);
  const root = unit && state.regionManager.find(`${action.tileKey}:${unit.featureId}`);
  return root ? buildCompletedRegion(state.board, state.regionManager, root)?.points : undefined;
}
