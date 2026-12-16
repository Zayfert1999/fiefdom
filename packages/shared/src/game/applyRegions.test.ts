/** Сценарий оценки дороги с двумя владельцами и повторной обработкой результата. */
import { expect, it } from 'vitest';
import { RegionManager } from './regionManager';
import { settleRegions } from './applyRegions';
import type { CompletedRegion } from './scoring';

it('начисляет полные очки при ничьей и не применяет регион дважды', () => {
  const rm = new RegionManager();
  rm.makeSet('0,0:road', 'road');
  for (const id of ['a', 'b']) rm.addMeeple('0,0:road', id);
  const event: CompletedRegion = {
    rootKey: '0,0:road', type: 'road', points: 2, winners: ['a', 'b'],
    isComplete: true, featureKeys: ['0,0:road'], meeples: [],
  };
  const board = new Map();
  const { deltas } = settleRegions(board, rm, [], [event]);
  for (const id of ['a', 'b']) {
    expect(deltas.get(id)).toMatchObject({ score: 2, meeplesReturned: 1 });
  }
  expect(settleRegions(board, rm, [], [event]).deltas.size).toBe(0);
});
