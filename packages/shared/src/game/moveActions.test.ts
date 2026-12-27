/** Доступность действий после стыковки и возврат при пустом запасе. */
import { expect, it } from 'vitest';
import { getTileDefinition } from '../content/tileData';
import { getAvailableActions } from './moveActions';
import { withPlacedUnits } from './placedUnits';
import { RegionManager } from './regionManager';
import { applyTileToBoardAndRM, getValidRotations } from './tileUtils';
import type { PlacedUnit, Player } from './types';
import { createUnitInventory } from './unitInventory';
import { createUnitRegistry } from './unitRegistry';

it('предлагает только свой активный отзыв при нулевом запасе и валидной установке', () => {
  const keeper = {
    id: 'keeper', expansionId: 'test',
    rules: {
      placement: { featureTypes: ['monastery'], requiresEmptyRegion: true },
      recallFeatureTypes: ['monastery'],
      blocksPlacement: true, majorityWeight: 1, returnsOnScoring: true,
    },
  } as const;
  const monastery = { ...getTileDefinition('tile_FFRF-M')!, geometrySeed: 'recall' };
  const { newBoard: board, newRM: regionManager } = applyTileToBoardAndRM(
    new Map(), new RegionManager(createUnitRegistry([keeper])), monastery, 0, 0, 0,
  );
  const player: Player = {
    id: 'a', name: 'Аня', color: '#334455', score: 0, pointsByCategory: {},
    inventory: createUnitInventory([{ id: keeper.id, initialCount: 1 }], { keeper: 0 }),
  };
  const unit: PlacedUnit = {
    id: 'keeper-1', unitType: keeper.id, playerId: player.id, featureId: 'monastery',
    color: player.color, x: 50, y: 50,
  };
  const tile = board.get('0,0')!;
  board.set('0,0', withPlacedUnits(tile, [unit, { ...unit, id: 'preview', isTemporary: true }]));
  regionManager.addUnit('0,0:monastery', player.id, keeper.id);
  const placement = { x: 1, y: 0, rotation: getValidRotations(monastery, board, 1, 0)[0] };
  const state = { board, regionManager, drawnTile: monastery, players: [player], currentTurn: 0 };
  const before = regionManager.serialize();

  expect(getAvailableActions(state, player.id, placement)).toEqual([
    { type: 'skip' }, { type: 'recallUnit', tileKey: '0,0', unitId: unit.id },
  ]);
  expect(getAvailableActions(state, 'other', placement)).toEqual([]);
  expect(getAvailableActions(state, player.id, { ...placement, x: 0 })).toEqual([]);
  expect(regionManager.serialize()).toEqual(before);
  expect(board.size).toBe(1);

  const skip = [{ type: 'skip' }];
  expect(getAvailableActions({ ...state, players: [{ ...player, id: 'other' }] }, 'other', placement)).toEqual(skip);
  expect(getAvailableActions({ ...state, players: [{ ...player, inventory: {} }] }, player.id, placement)).toEqual(skip);
  regionManager.markScored('0,0:monastery', 3, false);
  expect(getAvailableActions(state, player.id, placement)).toEqual(skip);
});
