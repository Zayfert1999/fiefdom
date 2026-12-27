/** Подготовка размещения и допустимые действия после объединения регионов новым тайлом. */
import { getPlacedUnits } from './placedUnits';
import type { RegionManager } from './regionManager';
import { applyTileToBoardAndRM, isValidPlacement, rotateFeatures } from './tileUtils';
import { GARDEN_REGION_ID, type PlacedTile, type Player, type TileInstance } from './types';
import { getUnitCount } from './unitInventory';
import type { UnitTypeId } from './unitRegistry';

export interface MovePlacement {
  x: number;
  y: number;
  rotation: PlacedTile['rotation'];
}

export type MoveAction =
  | { type: 'skip' }
  | { type: 'placeUnit'; unitType: UnitTypeId; featureId: string }
  | { type: 'recallUnit'; tileKey: string; unitId: string };

export interface TurnState {
  board: Map<string, PlacedTile>;
  regionManager: RegionManager;
  players: Player[];
  drawnTile: TileInstance | null;
  currentTurn: number;
}

export function prepareMovePlacement(
  board: Map<string, PlacedTile>,
  regionManager: RegionManager,
  tile: TileInstance,
  { x, y, rotation }: MovePlacement,
) {
  if (![0, 90, 180, 270].includes(rotation)) return { ok: false, error: 'INVALID_PLACEMENT' } as const;
  const tileKey = `${x},${y}`;
  if (board.has(tileKey)) return { ok: false, error: 'CELL_OCCUPIED' } as const;
  if (!isValidPlacement(board, x, y, rotateFeatures(tile.features, rotation))) {
    return { ok: false, error: 'INVALID_PLACEMENT' } as const;
  }
  const { newBoard, newRM } = applyTileToBoardAndRM(board, regionManager, tile, x, y, rotation);
  return { ok: true, board: newBoard, regionManager: newRM, tileKey, placedTile: newBoard.get(tileKey)! } as const;
}

export function checkUnitPlacement(
  player: Player,
  regionManager: RegionManager,
  tileKey: string,
  tile: Pick<PlacedTile, 'features' | 'gardenCenter'>,
  action: Extract<MoveAction, { type: 'placeUnit' }>,
) {
  if (!Object.prototype.hasOwnProperty.call(player.inventory, action.unitType)) {
    return { ok: false, error: 'INVALID_ACTION' } as const;
  }
  if (getUnitCount(player.inventory, action.unitType) <= 0) return { ok: false, error: 'NO_MEEPLES' } as const;
  const spot = action.featureId === GARDEN_REGION_ID && tile.gardenCenter
    ? tile.gardenCenter : tile.features.find(feature => feature.id === action.featureId)?.meepleSpot;
  if (!spot || !Number.isFinite(spot.x) || !Number.isFinite(spot.y)) {
    return { ok: false, error: 'FEATURE_NOT_FOUND' } as const;
  }
  if (!regionManager.canPlaceUnit(`${tileKey}:${action.featureId}`, action.unitType)) {
    return { ok: false, error: 'FEATURE_OCCUPIED' } as const;
  }
  return { ok: true, spot } as const;
}

type PreparedMove = Extract<ReturnType<typeof prepareMovePlacement>, { ok: true }>;

export function checkUnitRecall(
  move: PreparedMove,
  player: Player,
  { tileKey, unitId }: Extract<MoveAction, { type: 'recallUnit' }>,
) {
  if (tileKey === move.tileKey) return null;
  const tile = move.board.get(tileKey);
  const unit = getPlacedUnits(tile).find(candidate => candidate.id === unitId);
  if (!unit || unit.isTemporary || unit.playerId !== player.id ||
      !Object.prototype.hasOwnProperty.call(player.inventory, unit.unitType)) return null;

  const rules = move.regionManager.getUnitRules(unit.unitType);
  if (!rules.recallFeatureTypes?.length || !rules.returnsOnScoring || rules.majorityWeight <= 0) return null;
  const feature = tile?.features.find(candidate => candidate.id === unit.featureId);
  // Досрочная оценка разрешена для объектов, которые не соединяют порты.
  const isGarden = unit.featureId === GARDEN_REGION_ID && tile?.gardenCenter;
  if (!isGarden && (!feature || feature.ports.length !== 0)) return null;
  const key = `${tileKey}:${unit.featureId}`;
  const root = move.regionManager.find(key);
  const region = root ? move.regionManager.getMetadata(root) : undefined;
  if (!region || region.isScored || region.featureKeys.size !== 1 || !rules.recallFeatureTypes.includes(region.type)) return null;

  // Отзыв оценивает весь объект. Разрешаем его только при одной активной фигурке,
  // чтобы заодно не начислить очки и не вернуть другие фигуры.
  const owners = region.unitCounts.get(unit.unitType);
  return region.unitCounts.size === 1 && owners?.size === 1 && owners.get(player.id) === 1 ? root : null;
}

export function getPreparedActions(move: PreparedMove, player: Player): MoveAction[] {
  const actions: MoveAction[] = [{ type: 'skip' }];
  const { board, regionManager, tileKey, placedTile } = move;
  const featureIds = placedTile.features.map(feature => feature.id);
  if (placedTile.gardenCenter) featureIds.push(GARDEN_REGION_ID);
  const unitTypes = Object.keys(player.inventory);
  for (const unitType of unitTypes) {
    if (getUnitCount(player.inventory, unitType) <= 0) continue;
    for (const featureId of featureIds) {
      const action = { type: 'placeUnit', unitType, featureId } as const;
      if (checkUnitPlacement(player, regionManager, tileKey, placedTile, action).ok) actions.push(action);
    }
  }

  // Отзыв относится к уже выставленным фигуркам. Запас этого типа может быть пуст.
  if (!unitTypes.some(type => regionManager.getUnitRules(type).recallFeatureTypes?.length)) return actions;
  for (const [key, tile] of board) {
    if (key === tileKey) continue;
    for (const unit of getPlacedUnits(tile)) {
      const action = { type: 'recallUnit', tileKey: key, unitId: unit.id } as const;
      if (checkUnitRecall(move, player, action)) actions.push(action);
    }
  }
  return actions;
}

export function getAvailableActions(state: TurnState, playerId: string, placement: MovePlacement): MoveAction[] {
  const player = state.players[state.currentTurn];
  if (player?.id !== playerId || !state.drawnTile) return [];
  const move = prepareMovePlacement(state.board, state.regionManager, state.drawnTile, placement);
  return move.ok ? getPreparedActions(move, player) : [];
}
