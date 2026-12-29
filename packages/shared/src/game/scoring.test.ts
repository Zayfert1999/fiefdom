/** Регрессии замыкания по портам, финальной оценки полей и геометрии регионов. */
import { MEEPLE_UNIT_ID, spendUnit } from './unitInventory';
import { getPlacedUnits, createPlacedUnit, withPlacedUnits } from './placedUnits';
import { expect, it } from 'vitest';
import { settleRegions, finalizeRegions } from './applyRegions';
import { initializeGame } from './initializeGame';
import { RegionManager } from './regionManager';
import { createUnitRegistry } from './unitRegistry';
import { buildCompletedRegion, checkRegionCompleteness, findCompletedRegionsOnTile } from './scoring';
import { applyTileToBoardAndRM } from './tileUtils';
import type { PlacedTile } from './types';

const start = (expansions: string[]) => initializeGame({
  config: { expansions },
  players: ['a', 'b'].map(id => ({ id, color: '#334455', name: id })),
  seed: 'region-scenarios',
  deriveGeometrySeed: seed => seed,
});

function scenario(expansions: string[] = []) {
  const initial = start(expansions);
  let board = new Map<string, PlacedTile>();
  let rm = new RegionManager(createUnitRegistry(initial.content.units));
  const players = initial.players.map(player => ({ ...player }));
  return {
    get board() { return board; },
    get rm() { return rm; },
    scoreCategories: initial.content.scoreCategories,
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
      board.set(tileKey, withPlacedUnits(tile, [createPlacedUnit({ playerId: player.id, featureId, color: player.color, x: 50, y: 50 }, 'meeple')]));
      player.inventory = spendUnit(player.inventory, MEEPLE_UNIT_ID);
      rm.addUnit(`${tileKey}:${featureId}`, player.id, 'meeple');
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
  expect(result.players).toMatchObject([{ score: 14, inventory: { meeple: { available: 7 } } }, { score: 0, inventory: { meeple: { available: 7 } } }]);
  expect([...game.board.values()].every(tile => getPlacedUnits(tile).length === 0)).toBe(true);
  expect(game.rm.getMetadata('1,0:city_ew')?.scoredUnitCounts.get('meeple')).toEqual(new Map([['a', 2], ['b', 1]]));
});

it('финальная оценка объединённого поля учитывает уникальные завершённые города и даёт полные очки обоим лидерам', () => {
  const game = scenario(['farmers']);
  const north = game.place('tile_CFFF', 0, 0, 180);
  const south = game.place('tile_CFFF', 0, 1, 0);
  const neighborsField = game.place('tile_FFFF-M', -1, 0, 0);
  const secondField = game.place('tile_FFFF-M', -1, 2, 0);
  game.place('tile_CFFF', -2, 0, 270);
  const fieldId = neighborsField.features.find(feature => feature.type === 'field')!.id;
  game.claim('-1,0', fieldId, 0);
  game.claim('-1,2', secondField.features.find(feature => feature.type === 'field')!.id, 1);
  const join = game.place('tile_FFFF-M', -1, 1, 0);
  const completions = findCompletedRegionsOnTile(game.board, game.rm, south);
  expect(findCompletedRegionsOnTile(game.board, game.rm, join).every(({ type }) => type !== 'field')).toBe(true);
  settleRegions(game.board, game.rm, game.players, completions);
  const end = finalizeRegions(game.board, game.rm, game.players, game.scoreCategories);
  expect(end.regions).toMatchObject([{ type: 'field', points: 3, isComplete: false, winners: ['a', 'b'] }]);
  expect(end.players).toMatchObject([
    { score: 3, pointsByCategory: { field: 3 }, inventory: { meeple: { available: 7 } } },
    { score: 3, pointsByCategory: { field: 3 }, inventory: { meeple: { available: 7 } } },
  ]);
  expect(finalizeRegions(game.board, game.rm, game.players, start([]).content.scoreCategories).regions).toEqual([]);
  expect(end.regionManager.getMetadata(`${north.x},${north.y}:city_n`)?.isComplete).toBe(true);
});

it('после объединения занятых частей начисляет обоим лидерам полную стоимость города', () => {
  const game = scenario();
  game.place('tile_CFFF', -1, 0, 90);
  game.place('tile_CFFF', 1, 0, 270);
  game.claim('-1,0', 'city_n', 0);
  game.claim('1,0', 'city_n', 1);
  const last = game.place('tile_FCFC-S', 0, 0, 0);
  const completed = findCompletedRegionsOnTile(game.board, game.rm, last);
  expect(completed).toHaveLength(1);
  expect(completed[0]).toMatchObject({ type: 'city', points: 8, isComplete: true });
  expect(new Set(completed[0].winners)).toEqual(new Set(['a', 'b']));

  const result = settleRegions(game.board, game.rm, game.players, completed);
  expect(result.players).toMatchObject([
    { score: 8, inventory: { meeple: { available: 7 } }, pointsByCategory: { city: 8 } },
    { score: 8, inventory: { meeple: { available: 7 } }, pointsByCategory: { city: 8 } },
  ]);
  expect([...game.board.values()].every(tile => getPlacedUnits(tile).length === 0)).toBe(true);
});

it('одним ходом оценивает занятые город и монастырь и возвращает обе фигурки', () => {
  const game = scenario();
  game.place('tile_FFFF-M', 0, 0, 0);
  game.claim('0,0', 'monastery', 0);
  game.place('tile_FFFF-M', 1, -1, 0);
  game.place('tile_FFFF-M', 0, 1, 0);
  game.place('tile_FFFF-M', 1, 1, 0);
  game.place('tile_FFRF-M', -1, -1, 90);
  game.place('tile_CFFF', -1, 0, 270);
  game.place('tile_CFFF', -1, 1, 270);
  game.place('tile_CFFF', 1, 0, 90);
  game.place('tile_CFFF', 0, -2, 180);
  game.claim('0,-2', 'city_n', 1);

  const last = game.place('tile_CFFF', 0, -1, 0);
  const completed = findCompletedRegionsOnTile(game.board, game.rm, last);
  expect(completed.filter(region => region.winners.length)).toEqual(expect.arrayContaining([
    expect.objectContaining({ type: 'city', points: 4, winners: ['b'] }),
    expect.objectContaining({ type: 'monastery', points: 9, winners: ['a'] }),
  ]));
  const result = settleRegions(game.board, game.rm, game.players, completed);
  expect(result.players).toMatchObject([
    { score: 9, inventory: { meeple: { available: 7 } }, pointsByCategory: { monastery: 9 } },
    { score: 4, inventory: { meeple: { available: 7 } }, pointsByCategory: { city: 4 } },
  ]);
  expect([...game.board.values()].every(tile => getPlacedUnits(tile).length === 0)).toBe(true);
});

it('открытый щитованный город получает по одному очку за тайл и щит', () => {
  const game = scenario();
  game.place('tile_FCFC-S', 0, 0, 0);
  game.claim('0,0', 'city_ew', 0);
  const city = game.board.get('0,0')!;
  expect(buildCompletedRegion(game.board, game.rm, '0,0:city_ew')).toMatchObject({ points: 2, isComplete: false });
  // Сдвиг или отсутствие визуального спота не меняют начисление за атрибут каталога.
  const feature = city.features.find(entry => entry.id === 'city_ew')!;
  const board = new Map(game.board).set('0,0', {
    ...city, features: city.features.map(entry => entry === feature ? { ...feature, shieldSpot: undefined } : entry),
  });
  const result = finalizeRegions(board, game.rm, game.players, game.scoreCategories);
  expect(result.players[0]).toMatchObject({ pointsByCategory: { city: 2 }, inventory: { meeple: { available: 7 } } });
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
