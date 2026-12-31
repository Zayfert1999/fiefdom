/** Доступ к действиям текущего хода и предварительная стоимость отзыва. */
import { getPlacedUnits } from '@fiefdom/shared/game/placedUnits';
import { buildCompletedRegion } from '@fiefdom/shared/game/scoring';
import { GARDEN_REGION_ID } from '@fiefdom/shared/game/types';
import type { GameStore } from './useGameStore';
import type { UnitActionDraft, UnitActionSelection } from './types';

export function ownsTurn(state: GameStore): boolean {
  return state.roomId === null || (state.isConnected && !state.isReconnecting &&
    state.players[state.currentTurn]?.id === state.playerId);
}

export function activeUnitDraft(state: GameStore) {
  return state.phase === 'unitAction' && ownsTurn(state) ? state.unitActionDraft : null;
}

export function matchesPlacementChoice(draft: UnitActionDraft, action: Extract<UnitActionSelection, { type: 'placeUnit' }>) {
  // Сад можно выбрать напрямую, пока для него есть только один допустимый тип.
  return draft.unitType === action.unitType || (action.featureId === GARDEN_REGION_ID &&
    !draft.actions.some(candidate => candidate.type === 'placeUnit' &&
      candidate.featureId === action.featureId && candidate.unitType !== action.unitType));
}

export function recallPoints(state: GameStore, action: Extract<UnitActionSelection, { type: 'recallUnit' }>) {
  const unit = getPlacedUnits(state.board.get(action.tileKey)).find(unit => unit.id === action.unitId);
  const root = unit && state.regionManager.find(`${action.tileKey}:${unit.featureId}`);
  return root ? buildCompletedRegion(state.board, state.regionManager, root)?.points : undefined;
}
