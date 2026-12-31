/** Атомарная установка тайла, действие с фигуркой и оценка регионов. */
import { toSvg } from '../utils/coordUtils';
import { settleRegions } from './applyRegions';
import { buildCompletedRegion, scanRegionCompletions, type CompletedRegion } from './scoring';
import { spendUnit } from './unitInventory';
import { createPlacedUnit, withPlacedUnits } from './placedUnits';
import { checkUnitPlacement, checkUnitRecall, prepareMovePlacement, type MoveAction, type MovePlacement, type TurnState } from './moveActions';

export type { MovePlacement } from './moveActions';

export function applyMove(
  state: TurnState,
  playerId: string,
  placement: MovePlacement,
  action: MoveAction,
) {
  const player = state.players[state.currentTurn];
  const tile = state.drawnTile;
  if (player?.id !== playerId) return { ok: false, error: 'NOT_YOUR_TURN' } as const;
  if (!tile) return { ok: false, error: 'NO_TILE_DRAWN' } as const;
  const move = prepareMovePlacement(state.board, state.regionManager, tile, placement);
  if (!move.ok) return move;
  const { board: newBoard, regionManager: newRM, tileKey } = move;
  let placedTile = move.placedTile;
  let players = state.players;
  const evaluations: CompletedRegion[] = [];
  switch (action?.type) {
    case 'skip':
      break;
    case 'placeUnit': {
      // Координаты фигурки сохраняются в локальной системе исходного тайла.
      const checked = checkUnitPlacement(player, newRM, tileKey, tile, action);
      if (!checked.ok) return checked;
      const { spot } = checked;
      const { featureId, unitType } = action;
      const unit = createPlacedUnit({ playerId, featureId, color: player.color, x: toSvg(spot.x), y: toSvg(spot.y) }, unitType);
      placedTile = withPlacedUnits(placedTile, [unit]);
      newBoard.set(tileKey, placedTile);
      newRM.addUnit(`${tileKey}:${featureId}`, playerId, unitType);
      players = [...players];
      players[state.currentTurn] = { ...player, inventory: spendUnit(player.inventory, unitType) };
      break;
    }
    case 'recallUnit': {
      const root = checkUnitRecall(move, player, action);
      const region = root ? buildCompletedRegion(newBoard, newRM, root) : null;
      if (!region) return { ok: false, error: 'INVALID_ACTION' } as const;
      // Учитываем новый тайл в стоимости отзыва. Если он одновременно завершил
      // объект, общая оценка возьмёт первое событие для этого региона.
      evaluations.push({ ...region, reason: 'recall' });
      break;
    }
    default:
      return { ok: false, error: 'INVALID_ACTION' } as const;
  }

  const completions = scanRegionCompletions(newBoard, newRM, placedTile);
  evaluations.push(...completions.evaluations);
  const settled = settleRegions(newBoard, newRM, players, evaluations);
  for (const root of completions.previouslyScored) newRM.markComplete(root);
  return { ok: true, board: newBoard, regionManager: newRM, placedTile, ...settled } as const;
}
