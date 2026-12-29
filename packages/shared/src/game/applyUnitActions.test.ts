/** Атомарная установка и отзыв фигурок дополнения на реальных тайлах. */
import { expect, it } from 'vitest';
import { getTileDefinition } from '../content/tileData';
import { applyMove } from './applyMove';
import { finalizeRegions } from './applyRegions';
import { getAvailableActions } from './moveActions';
import { getPlacedUnits, createPlacedUnit, withPlacedUnits } from './placedUnits';
import { RegionManager } from './regionManager';
import { baseScoreCategories, createScoreBreakdown } from './scoreCategories';
import { applyTileToBoardAndRM } from './tileUtils';
import type { Player } from './types';
import { createUnitInventory } from './unitInventory';
import { createUnitRegistry, unitRegistry } from './unitRegistry';

const monastery = { ...getTileDefinition('tile_FFFF-M')!, geometrySeed: 'recall' };
const cap = { ...getTileDefinition('tile_FFRF-M')!, geometrySeed: 'recall-cap' };
const keeper = {
  id: 'keeper', expansionId: 'test',
  rules: {
    placement: { featureTypes: ['monastery'], requiresEmptyRegion: true },
    recallFeatureTypes: ['monastery'],
    blocksPlacement: true, majorityWeight: 1, returnsOnScoring: true,
  },
} as const;
const meeple = unitRegistry.getUnit('meeple')!;
const units = createUnitRegistry([keeper, meeple]);

function player(id: string): Player {
  return {
    id, name: id, color: '#334455', score: 0,
    inventory: createUnitInventory([{ id: keeper.id, initialCount: 1 }, { id: meeple.id, initialCount: 1 }]),
    pointsByCategory: createScoreBreakdown(baseScoreCategories),
  };
}

function startWithKeeper() {
  const { newBoard, newRM } = applyTileToBoardAndRM(new Map(), new RegionManager(units), monastery, 0, -1, 0);
  const state = { board: newBoard, regionManager: newRM, drawnTile: monastery, currentTurn: 0, players: ['a', 'b'].map(player) };
  const placement = { x: 0, y: 0, rotation: 0 } as const;
  const place = { type: 'placeUnit', unitType: keeper.id, featureId: 'monastery' } as const;
  expect(getAvailableActions(state, 'a', placement)).toContainEqual(place);
  const result = applyMove(state, 'a', placement, place);
  if (!result.ok) throw new Error(result.error);
  expect(result.players[0].inventory.keeper.available).toBe(0);
  const [unit] = getPlacedUnits(result.board.get('0,0'));
  expect(unit.unitType).toBe(keeper.id);
  return { ...result, drawnTile: monastery, currentTurn: 0, recall: { type: 'recallUnit', tileKey: '0,0', unitId: unit.id } as const };
}

const surroundingCells = [[1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];

it('отклоняет чужую и устаревшую цель без изменения снимка, затем возвращает фигуру ровно один раз', () => {
  const state = startWithKeeper();
  const placement = { x: 1, y: 0, rotation: 0 } as const;
  const before = { board: [...state.board], regionManager: state.regionManager.serialize(), players: state.players };
  expect(applyMove({ ...state, currentTurn: 1 }, 'b', placement, state.recall)).toEqual({ ok: false, error: 'INVALID_ACTION' });
  expect(applyMove(state, 'a', placement, { ...state.recall, unitId: 'stale' })).toEqual({ ok: false, error: 'INVALID_ACTION' });
  expect(state.board.size).toBe(2);
  expect([...state.board]).toEqual(before.board);
  expect(state.regionManager.serialize()).toEqual(before.regionManager);
  expect(state.players).toBe(before.players);
  expect(state.drawnTile).toBe(monastery);

  const result = applyMove(state, 'a', placement, state.recall);
  if (!result.ok) throw new Error(result.error);
  expect(result.regions).toMatchObject([{ reason: 'recall', category: 'monastery', points: 3, isComplete: false, winners: ['a'] }]);
  expect(result.deltas.get('a')).toMatchObject({ score: 3, unitsReturned: new Map([[keeper.id, 1]]) });
  expect(getPlacedUnits(result.board.get('0,0'))).toEqual([]);
  expect(result.regionManager.getMetadata('0,0:monastery')).toMatchObject({ isScored: true, isComplete: false });
  expect(finalizeRegions(result.board, result.regionManager, result.players, baseScoreCategories).regions).toEqual([]);
});

it.each([0, 6])('при отзыве на соседстве %i дальнейшее окружение не приносит новых очков', recallAt => {
  const state = startWithKeeper();
  let work = state;
  for (const [index, [x, y]] of surroundingCells.entries()) {
    const result = applyMove(work, 'a', { x, y, rotation: 0 }, index === recallAt ? state.recall : { type: 'skip' });
    if (!result.ok) throw new Error(result.error);
    const events = result.regions.filter(region => region.rootKey === '0,0:monastery');
    expect(events).toHaveLength(index === recallAt ? 1 : 0);
    if (events.length) expect(events[0]).toMatchObject({
      reason: 'recall', points: recallAt + 3, isComplete: index === surroundingCells.length - 1,
    });
    work = { ...work, ...result };
  }
  expect(work.regionManager.getMetadata('0,0:monastery')).toMatchObject({ isScored: true, isComplete: true, points: recallAt + 3 });
  expect(work.players[0]).toMatchObject({
    score: recallAt + 3, pointsByCategory: { monastery: recallAt + 3 }, inventory: { keeper: { available: 1 } },
  });
});

it('возвращает несколько типов и публикует отзыв перед обычным завершением', () => {
  const { newBoard, newRM } = applyTileToBoardAndRM(new Map(), new RegionManager(units), cap, 0, 0, 90);
  const owner = player('a');
  const road = createPlacedUnit({ playerId: owner.id, color: owner.color, featureId: 'road_s', x: 50, y: 50 }, 'meeple');
  const cloister = { ...road, id: 'keeper-1', unitType: keeper.id, featureId: 'monastery' };
  newBoard.set('0,0', withPlacedUnits(newBoard.get('0,0')!, [road, cloister]));
  newRM.addUnit('0,0:monastery', owner.id, keeper.id);
  newRM.addUnit('0,0:road_s', owner.id, 'meeple');
  const state = {
    board: newBoard, regionManager: newRM, drawnTile: cap, currentTurn: 0,
    players: [{ ...owner, inventory: createUnitInventory([{ id: keeper.id, initialCount: 1 }, { id: meeple.id, initialCount: 1 }], { keeper: 0, meeple: 0 }) }],
  };
  const result = applyMove(state, owner.id, { x: -1, y: 0, rotation: 270 }, { type: 'recallUnit', tileKey: '0,0', unitId: cloister.id });
  if (!result.ok) throw new Error(result.error);
  expect(result.regions).toMatchObject([
    { reason: 'recall', category: 'monastery', points: 2 },
    { reason: 'completion', category: 'road', points: 2 },
  ]);
  expect(result.deltas.get(owner.id)).toMatchObject({ score: 4, unitsReturned: new Map([[keeper.id, 1], [meeple.id, 1]]) });
  expect(getPlacedUnits(result.board.get('0,0'))).toEqual([]);
});
