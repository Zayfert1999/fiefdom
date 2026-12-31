/** Регрессии атомарной оценки и согласованного снятия миплов с доски. */
import { expect, it } from 'vitest';
import { RegionManager } from './regionManager';
import { settleRegions } from './applyRegions';
import { buildCompletedRegion } from './scoring';
import { applyTileToBoardAndRM } from './tileUtils';
import { getTileDefinition } from '../content/tileData';
import type { PlacedTile } from './types';
import { initializeGame } from './initializeGame';
import { getPlacedUnits, createPlacedUnit, withPlacedUnits } from './placedUnits';

function roadPair() {
  const tile = getTileDefinition('tile_FFRF-M')!;
  const put = (board: Map<string, PlacedTile>, rm: RegionManager, x: number, y: number, rotation: 0 | 180) =>
    applyTileToBoardAndRM(board, rm, tile, x, y, rotation);
  let board = new Map<string, PlacedTile>();
  let rm = new RegionManager();
  for (const [x, y, rotation] of [[0, 0, 0], [0, 1, 180], [2, 0, 0], [2, 1, 180]] as const) {
    ({ newBoard: board, newRM: rm } = put(board, rm, x, y, rotation));
  }
  for (const [key, id] of [['0,0', 'a'], ['0,1', 'b'], ['2,0', 'a']]) {
    const tile = board.get(key)!;
    board.set(key, withPlacedUnits(tile, [createPlacedUnit({ playerId: id, featureId: 'road_s', color: '#000', x: 0, y: 0 }, 'meeple')]));
    rm.addUnit(`${key}:road_s`, id, 'meeple');
  }
  return { board, rm };
}

it('возвращает миплов по текущей доске и дважды не оценивает регион', () => {
  const { board, rm } = roadPair();
  const event = buildCompletedRegion(board, rm, '0,0:road_s')!;
  const { deltas, regions } = settleRegions(board, rm, [], [{ ...event, meeples: [] }, event]);
  expect(regions).toHaveLength(1);
  expect(regions[0].meeples).toEqual(event.meeples);
  for (const id of ['a', 'b']) {
    expect(deltas.get(id)).toMatchObject({ score: 2, unitsReturned: new Map([['meeple', 1]]) });
  }
  expect(getPlacedUnits(board.get('0,0'))).toHaveLength(0);
  expect(getPlacedUnits(board.get('0,1'))).toHaveLength(0);
  expect(getPlacedUnits(board.get('2,0'))).toHaveLength(1);
  expect(settleRegions(board, rm, [], [event]).deltas.size).toBe(0);
});

it('обнаруживает рассогласование доски и DSU до оценки любого региона группы', () => {
  const { board, rm } = roadPair();
  const events = ['0,0:road_s', '2,0:road_s'].map(root => buildCompletedRegion(board, rm, root)!);
  const damaged = new Map(board).set('2,0', withPlacedUnits(board.get('2,0')!, []));
  const expectedBoard = new Map(damaged);
  const expectedRegions = rm.serialize();
  expect(() => settleRegions(damaged, rm, [], events)).toThrow(/не согласованы с доской/);
  expect(damaged).toEqual(expectedBoard);
  expect(rm.serialize()).toEqual(expectedRegions);
});

it('отклоняет переполнение запаса до снятия фигурок и выставления отметки оценки', () => {
  const { board, rm } = roadPair();
  const { players } = initializeGame({
    config: { expansions: [] },
    players: ['a', 'b'].map(id => ({ id, name: id, color: '#000' })),
    seed: 'full-inventory',
    deriveGeometrySeed: seed => seed,
  });
  const event = buildCompletedRegion(board, rm, '0,0:road_s')!;
  const before = rm.serialize();
  expect(() => settleRegions(board, rm, players, [event])).toThrow(/Недопустимое изменение запаса/);
  expect(getPlacedUnits(board.get('0,0'))).toHaveLength(1);
  expect(getPlacedUnits(board.get('0,1'))).toHaveLength(1);
  expect(rm.serialize()).toEqual(before);
});
