/** Регрессии состава категорий и начисления по категории события. */
import { expect, it } from 'vitest';
import { createContentRegistry } from '../content/contentRegistry';
import { contentRegistry } from '../content/registry';
import { resolveGameContent } from '../content/resolveGameContent';
import { getTileDefinition } from '../content/tileData';
import { settleRegions } from './applyRegions';
import { createPlacedUnit, withPlacedUnits } from './placedUnits';
import { RegionManager } from './regionManager';
import { baseScoreCategories, createScoreBreakdown, createScoreCategoryRegistry, restoreScoreBreakdown } from './scoreCategories';
import { buildCompletedRegion } from './scoring';
import { applyTileToBoardAndRM } from './tileUtils';
import type { Player } from './types';
import { createUnitInventory } from './unitInventory';

const garden = { id: 'garden', expansionId: 'test-garden', order: 40 };
const expansion = {
  id: garden.expansionId, version: '1.0.0', name: 'Тестовый набор', description: '', pieces: {}, tiles: [],
};
const catalog = createContentRegistry(
  [contentRegistry.getExpansion('base'), expansion], undefined, [garden, ...baseScoreCategories],
);

it('добавляет категорию только из выбранного набора и сохраняет порядок', () => {
  expect(resolveGameContent({ expansions: [] }, catalog).scoreCategories.map(({ id }) => id))
    .toEqual(['city', 'road', 'monastery', 'field']);
  const { scoreCategories } = resolveGameContent({ expansions: [expansion.id] }, catalog);
  expect(scoreCategories.map(({ id }) => id)).toEqual(['city', 'road', 'monastery', 'garden', 'field']);
  expect(createScoreBreakdown(scoreCategories)).toEqual({ city: 0, road: 0, monastery: 0, garden: 0, field: 0 });
  expect(restoreScoreBreakdown({ city: 2 }, scoreCategories)).toMatchObject({ city: 2, garden: 0 });
  expect(() => createScoreCategoryRegistry([garden, garden])).toThrow(/Повторная категория/);
});

it('начисляет очки по категории события и сохраняет геометрическую незавершённость при досрочной оценке', () => {
  const { units, scoreCategories } = resolveGameContent({ expansions: [expansion.id] }, catalog);
  const tile = getTileDefinition('tile_FFRF-M')!;
  const { newBoard: board, newRM: regions } = applyTileToBoardAndRM(new Map(), new RegionManager(), tile, 0, 0, 0);
  const unit = createPlacedUnit({ playerId: 'a', color: '#334455', featureId: 'road_s', x: 50, y: 50 }, 'meeple');
  board.set('0,0', withPlacedUnits(board.get('0,0')!, [unit]));
  regions.addUnit('0,0:road_s', 'a', 'meeple');
  const player: Player = {
    id: 'a', name: 'Аня', color: '#334455', score: 0,
    inventory: createUnitInventory(units, { meeple: 7 }), pointsByCategory: createScoreBreakdown(scoreCategories),
  };
  const event = buildCompletedRegion(board, regions, '0,0:road_s')!;
  expect(event).toMatchObject({ category: 'road', reason: 'final', isComplete: false });
  const before = regions.serialize();
  expect(() => settleRegions(board, regions, [player], [{ ...event, category: 'missing' }])).toThrow(/отсутствует в составе/);
  expect(regions.serialize()).toEqual(before);
  expect(board.get('0,0')?.units).toEqual([unit]);

  const early = { ...event, category: 'garden', reason: 'recall' as const };
  const result = settleRegions(board, regions, [player], [early, early]);
  expect(result.regions).toMatchObject([{ type: 'road', category: 'garden', reason: 'recall', isComplete: false }]);
  const [winner] = result.players;
  expect(winner).toMatchObject({ score: 1, pointsByCategory: { garden: 1, road: 0 }, inventory: { meeple: { available: 8 } } });
  expect(winner.score).toBe(Object.values(winner.pointsByCategory).reduce((sum, points) => sum + points, 0));
  expect(regions.getMetadata(event.rootKey)).toMatchObject({ isScored: true, isComplete: false });
  expect(settleRegions(board, regions, result.players, [early]).regions).toEqual([]);
});
