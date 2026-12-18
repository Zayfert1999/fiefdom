/** Регрессии замыкания по портам, финальной оценки полей и геометрии регионов. */
import { expect, it } from 'vitest';
import { settleRegions, finalizeRegions } from './applyRegions';
import { initializeGame } from './initializeGame';
import { RegionManager } from './regionManager';
import { buildCompletedRegion, checkRegionCompleteness, findCompletedRegionsOnTile } from './scoring';
import { applyTileToBoardAndRM } from './tileUtils';
import type { PlacedTile } from './types';

const initial = initializeGame({
  config: { expansions: [] },
  players: ['a', 'b'].map(id => ({ id, color: '#334455', name: id })),
  seed: 'region-scenarios',
  deriveGeometrySeed: seed => seed,
});

function scenario() {
  let board = new Map<string, PlacedTile>();
  let rm = new RegionManager();
  const players = initial.players.map(player => ({ ...player }));
  return {
    get board() { return board; },
    get rm() { return rm; },
    players,
    place(id: string, x: number, y: number, rotation: PlacedTile['rotation']) {
      const tile = initial.deck.find(candidate => candidate.id === id);
      if (!tile) throw new Error(`Отсутствует шаблон ${id}`);
      const result = applyTileToBoardAndRM(board, rm, tile, x, y, rotation);
      board = result.newBoard;
      rm = result.newRM;
      return board.get(`${x},${y}`)!;
    },
    claim(tileKey: string, featureId: string, playerIndex: number) {
      const tile = board.get(tileKey)!;
      const player = players[playerIndex];
      tile.meeple = { playerId: player.id, featureId, color: player.color, x: 50, y: 50 };
      player.meepleCount--;
      rm.addMeeple(`${tileKey}:${featureId}`, player.id);
      rm.addOwner(`${tileKey}:${featureId}`, player.id);
    },
  };
}

it('замыкает кольцевую дорогу без миплов и считает уникальные тайлы', () => {
  const game = scenario();
  game.place('tile_FRRF', 0, 0, 0);
  game.place('tile_FRRF', 1, 0, 90);
  game.place('tile_FRRF', 1, 1, 180);
  expect(checkRegionCompleteness(game.board, game.rm, '0,0:road_se', 'road')).toBe(false);
  const last = game.place('tile_FRRF', 0, 1, 270);
  const regions = findCompletedRegionsOnTile(game.board, game.rm, last);
  expect(regions).toMatchObject([{ type: 'road', points: 4, isComplete: true, winners: [] }]);
  settleRegions(game.board, game.rm, game.players, regions);
  expect(findCompletedRegionsOnTile(game.board, game.rm, last)).toEqual([]);
});

it('отклоняет отсутствующую фичу и смежные порты в разных корнях', () => {
  const game = scenario();
  game.place('tile_FFRF-M', 0, 0, 0);
  game.place('tile_FFRF-M', 0, 1, 180);
  expect(checkRegionCompleteness(game.board, game.rm, '0,0:road_s', 'road')).toBe(true);
  const disconnected = new RegionManager();
  disconnected.makeSet('0,0:road_s', 'road');
  disconnected.makeSet('0,1:road_s', 'road');
  expect(checkRegionCompleteness(game.board, disconnected, '0,0:road_s', 'road')).toBe(false);
  const missing = new Map(game.board);
  missing.delete('0,1');
  expect(checkRegionCompleteness(missing, game.rm, '0,0:road_s', 'road')).toBe(false);
});

it('считает два щита и возвращает двух миплов победителю и одного проигравшему', () => {
  const game = scenario();
  // Сначала три занятых участка. Последующие тайлы соединяют их в один город.
  game.place('tile_CFFF', -1, 0, 90);
  game.place('tile_FCFC-S', 1, 0, 0);
  game.place('tile_CFFF', 3, 0, 270);
  game.claim('-1,0', 'city_n', 0);
  game.claim('1,0', 'city_ew', 1);
  game.claim('3,0', 'city_n', 0);
  game.place('tile_FCFC-S', 0, 0, 0);
  const last = game.place('tile_FCFC', 2, 0, 0);
  const found = findCompletedRegionsOnTile(game.board, game.rm, last);
  expect(found).toMatchObject([{ type: 'city', points: 14, winners: ['a'], isComplete: true }]);
  const result = settleRegions(game.board, game.rm, game.players, found);
  expect(result.players).toMatchObject([{ score: 14, meepleCount: 8 }, { score: 0, meepleCount: 8 }]);
  expect([...game.board.values()].every(tile => !tile.meeple)).toBe(true);
  expect(game.rm.getMetadata('1,0:city_ew')?.scoredMeepleCounts).toEqual(new Map([['a', 2], ['b', 1]]));
});

it('финальная оценка поля учитывает один завершённый город, доступный по нескольким фичам', () => {
  const game = scenario();
  const north = game.place('tile_CFFF', 0, 0, 180);
  const south = game.place('tile_CFFF', 0, 1, 0);
  const neighborsField = game.place('tile_FFFF-M', -1, 0, 0);
  game.place('tile_FFFF-M', -1, 1, 0);
  game.place('tile_CFFF', -2, 0, 270);
  settleRegions(game.board, game.rm, game.players, findCompletedRegionsOnTile(game.board, game.rm, south));
  const fieldId = neighborsField.features.find(feature => feature.type === 'field')!.id;
  game.claim('-1,0', fieldId, 0);
  const end = finalizeRegions(game.board, game.rm, game.players);
  expect(end.regions).toMatchObject([{ type: 'field', points: 3, isComplete: false }]);
  expect(end.players[0]).toMatchObject({ score: 3, meepleCount: 8 });
  expect(end.regionManager.getMetadata(`${north.x},${north.y}:city_n`)?.isComplete).toBe(true);
});

it('открытый щитованный город получает по одному очку за тайл и щит', () => {
  const game = scenario();
  const city = game.place('tile_FCFC-S', 0, 0, 0);
  game.claim('0,0', 'city_ew', 0);
  expect(buildCompletedRegion(game.board, game.rm, '0,0:city_ew')).toMatchObject({ points: 2, isComplete: false });
  // Сдвиг или отсутствие визуального спота не меняют начисление за атрибут каталога.
  const feature = city.features.find(entry => entry.id === 'city_ew')!;
  const board = new Map(game.board).set('0,0', {
    ...city, features: city.features.map(entry => entry === feature ? { ...feature, shieldSpot: undefined } : entry),
  });
  const result = finalizeRegions(board, game.rm, game.players);
  expect(result.players[0]).toMatchObject({ pointsByCategory: { city: 2 }, meepleCount: 8 });
  expect(result.regionManager.getMetadata('0,0:city_ew')).toMatchObject({ isScored: true, isComplete: false });
});

it.each([[1, 0], [1, 1]])('замыкает монастырь последним соседом (%s,%s)', (x, y) => {
  const game = scenario();
  game.place('tile_FFFF-M', 0, 0, 0);
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if ((dx || dy) && (dx !== x || dy !== y)) game.place('tile_FFFF-M', dx, dy, 0);
    }
  }
  game.claim('0,0', 'monastery', 0);
  const last = game.place('tile_FFFF-M', x, y, 0);
  expect(findCompletedRegionsOnTile(game.board, game.rm, last)).toMatchObject([
    { type: 'monastery', points: 9, winners: ['a'], isComplete: true },
  ]);
});
