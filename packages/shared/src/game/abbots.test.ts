/** Правила активного дополнения на штатной колоде и игровом цикле Shared. */
import { describe, expect, it } from 'vitest';
import { toSvg } from '../utils/coordUtils';
import { applyMove } from './applyMove';
import { finalizeRegions } from './applyRegions';
import { initializeGame } from './initializeGame';
import { getAvailableActions, type MoveAction, type MovePlacement, type TurnState } from './moveActions';
import { createPlacedUnit, getPlacedUnits, withPlacedUnits } from './placedUnits';
import { RegionManager } from './regionManager';
import { buildCompletedRegion } from './scoring';
import { applyTileToBoardAndRM, getValidPlacementCells, getValidRotations } from './tileUtils';
import { createUnitInventory, getTotalUnitCount } from './unitInventory';
import { createUnitRegistry } from './unitRegistry';

const profiles = ['a', 'b'].map(id => ({ id, name: id, color: '#334455' }));
const start = (enabled = true) => initializeGame({
  config: { expansions: enabled ? ['abbots'] : [] }, players: profiles, seed: 'abbots', deriveGeometrySeed: seed => seed,
});
const skip = { type: 'skip' } as const;
const garden = { type: 'placeUnit', unitType: 'abbot', featureId: 'garden' } as const;
const monk = { type: 'placeUnit', unitType: 'abbot', featureId: 'monastery' } as const;
const meeple = { type: 'placeUnit', unitType: 'meeple', featureId: 'monastery' } as const;
const placeAt = (x: number, y: number, rotation: MovePlacement['rotation'] = 0): MovePlacement => ({ x, y, rotation });
const getTile = (game: ReturnType<typeof start>, id: string) => game.deck.find(tile => tile.id === id)!;

function commit(state: TurnState, placement: MovePlacement, action: MoveAction = skip) {
  const result = applyMove(state, state.players[state.currentTurn].id, placement, action);
  if (!result.ok) throw new Error(result.error);
  return result;
}

function startGarden() {
  const game = start();
  const monastery = getTile(game, 'tile_FFFF-M');
  const { newBoard, newRM } = applyTileToBoardAndRM(new Map(),
    new RegionManager(createUnitRegistry(game.content.units)), monastery, 0, 1, 0);
  const state = { ...game, board: newBoard, regionManager: newRM, drawnTile: getTile(game, 'tile_CFFF-G') };
  const first = commit(state, placeAt(0, 0), garden);
  const [unit] = getPlacedUnits(first.board.get('0,0'));
  const recall = { type: 'recallUnit', tileKey: '0,0', unitId: unit.id } as const;
  return { game, monastery, state: { ...state, ...first, drawnTile: monastery }, recall };
}

const surrounding = [
  [1, 1], [1, 0], [1, -1], [0, -1], [-1, -1], [-1, 0], [-1, 1],
] as const;

describe('дополнение «Аббаты»', () => {
  it('добавляет одну фигурку, восемь игровых целей и категорию очков при прежней колоде', () => {
    const base = start(false);
    const active = start();
    expect(active.content.expansions).toContainEqual({ id: 'abbots', version: '1.0.0' });
    expect(active.deck.map(({ id, geometrySeed }) => [id, geometrySeed]))
      .toEqual(base.deck.map(({ id, geometrySeed }) => [id, geometrySeed]));
    expect(active.totalTiles).toBe(72);
    expect(base.deck.every(tile => !tile.gardenCenter)).toBe(true);
    expect(active.deck.filter(tile => tile.gardenCenter)).toHaveLength(8);
    expect(active.players.map(player => getTotalUnitCount(player.inventory))).toEqual([8, 8]);
    expect(base.players.map(player => getTotalUnitCount(player.inventory))).toEqual([7, 7]);
    expect(active.content.scoreCategories.map(category => category.id)).toEqual(['city', 'road', 'monastery', 'garden']);
    expect(base.players[0].pointsByCategory).not.toHaveProperty('garden');
  });

  it.each(['tile_CFFF-G', 'tile_FFRF-M'])('сверяет допустимость мипла и аббата на всех объектах %s', tileId => {
    const game = start();
    const drawnTile = getTile(game, tileId);
    const [cell] = getValidPlacementCells(drawnTile, game.board);
    const [x, y] = cell.split(',').map(Number);
    const placement = placeAt(x, y, getValidRotations(drawnTile, game.board, x, y)[0]);
    const turn = { ...game, drawnTile };
    const actions = getAvailableActions(turn, 'a', placement);
    const features = drawnTile.gardenCenter
      ? [...drawnTile.features, { id: 'garden', type: 'garden' }]
      : drawnTile.features;
    for (const { id, type } of features) {
      for (const unitType of ['meeple', 'abbot']) {
        const action = { type: 'placeUnit', unitType, featureId: id } as const;
        const legal = unitType === 'meeple' ? type !== 'garden' && type !== 'field' : type === 'monastery' || type === 'garden';
        expect(actions.some(candidate => candidate.type === 'placeUnit' &&
          candidate.unitType === unitType && candidate.featureId === id), `${unitType}/${type}`).toBe(legal);
        expect(applyMove(turn, 'a', placement, action).ok, `${unitType}/${type}`).toBe(legal);
      }
    }
  });

  it('отделяет сад от поля, использует центр каталога и разрешает сад только аббату', () => {
    for (const enabled of [false, true]) {
      const state = start(enabled);
      const drawnTile = getTile(state, 'tile_CFFF-G');
      const placement = placeAt(0, 1, getValidRotations(drawnTile, state.board, 0, 1)[0]);
      expect(placement.rotation).not.toBe(0);
      const turn = { ...state, drawnTile };
      const actions = getAvailableActions(turn, 'a', placement);
      expect(actions.some(action => action.type === 'placeUnit' && action.featureId === 'garden')).toBe(enabled);
      expect(applyMove(turn, 'a', placement, { ...garden, unitType: 'meeple' }).ok).toBe(false);
      if (!enabled) {
        expect(applyMove(turn, 'a', placement, garden).ok).toBe(false);
        const placed = commit(turn, placement);
        expect(placed.regionManager.getMetadata('0,1:garden')).toBeUndefined();
        continue;
      }

      expect(actions).toContainEqual(garden);
      expect(actions).not.toContainEqual({ ...garden, featureId: drawnTile.features.find(feature => feature.type === 'field')?.id });
      expect(applyMove(turn, 'a', placement, { ...garden, featureId: 'city_n' }).ok).toBe(false);
      const { placedTile, regionManager, players } = commit(turn, placement, garden);
      const [unit] = getPlacedUnits(placedTile);
      expect(unit).toMatchObject({
        x: toSvg(drawnTile.gardenCenter!.x), y: toSvg(drawnTile.gardenCenter!.y), unitType: 'abbot',
      });
      expect(placedTile.features).toHaveLength(drawnTile.features.length);
      expect(regionManager.getMetadata('0,1:garden')).toMatchObject({ type: 'garden', featureKeys: new Set(['0,1:garden']) });
      expect(players[0].inventory).toMatchObject({ meeple: { available: 7 }, abbot: { available: 0 } });
    }
  });

  it('отзывает сад издалека при пустом запасе, отклоняет чужую цель и исключает повторную выплату', () => {
    const { game, state, recall } = startGarden();
    const players = state.players.map(player => player.id === 'a'
      ? { ...player, inventory: createUnitInventory(game.content.units, { meeple: 0, abbot: 0 }) } : player);
    const turn = { ...state, players };
    const remote = placeAt(0, 2);
    expect(getAvailableActions(turn, 'a', remote)).toEqual([skip, recall]);
    const before = turn.regionManager.serialize();
    expect(applyMove({ ...turn, currentTurn: 1 }, 'b', remote, recall)).toMatchObject({ ok: false, error: 'INVALID_ACTION' });
    expect(applyMove(turn, 'a', remote, { ...recall, unitId: 'unknown' }).ok).toBe(false);
    expect(turn.regionManager.serialize()).toEqual(before);
    expect(getPlacedUnits(turn.board.get('0,0'))).toHaveLength(1);

    const result = commit(turn, remote, recall);
    expect(result.regions).toMatchObject([{ type: 'garden', category: 'garden', reason: 'recall', points: 2, isComplete: false }]);
    expect(result.regionManager.getMetadata('0,0:garden')).toMatchObject({ isScored: true, isComplete: false });
    expect(result.players[0]).toMatchObject({ score: 2, pointsByCategory: { garden: 2, monastery: 0 }, inventory: { abbot: { available: 1 } } });
    expect(getPlacedUnits(result.board.get('0,0'))).toEqual([]);
    expect(finalizeRegions(result.board, result.regionManager, result.players, game.content.scoreCategories).regions).toEqual([]);
  });

  it.each(['early', 'surrounded', 'completeWithPlacement'] as const)('обрабатывает окружение сада при действии %s', mode => {
    const { game, monastery, state, recall } = startGarden();
    let turn = state;
    for (const [index, [x, y]] of surrounding.entries()) {
      const last = index === surrounding.length - 1;
      const drawnTile = y === -1 && x === 0 ? getTile(game, 'tile_CFFF') : monastery;
      const rotation = drawnTile === monastery ? 0 : 180;
      const recallsNow = (mode === 'early' && index === 1) || (mode === 'surrounded' && last);
      const action = recallsNow ? recall : mode === 'completeWithPlacement' && last ? meeple : skip;
      const result = commit({ ...turn, drawnTile }, placeAt(x, y, rotation), action);
      const gardenEvents = result.regions.filter(region => region.category === 'garden');
      if (mode === 'early') {
        expect(gardenEvents).toHaveLength(index === 1 ? 1 : 0);
        if (index === 1) expect(gardenEvents[0]).toMatchObject({ reason: 'recall', points: 4, isComplete: false });
      } else {
        expect(gardenEvents).toHaveLength(last ? 1 : 0);
        if (last) expect(gardenEvents[0]).toMatchObject({ reason: mode === 'surrounded' ? 'recall' : 'completion', points: 9, isComplete: true });
      }
      turn = { ...turn, ...result };
    }
    expect(turn.regionManager.getMetadata('0,0:garden')).toMatchObject({
      isScored: true, isComplete: true, points: mode === 'early' ? 4 : 9,
    });
    expect(turn.players[0].inventory.abbot.available).toBe(1);
    if (mode === 'completeWithPlacement') expect(getPlacedUnits(turn.board.get('-1,1'))).toMatchObject([{ unitType: 'meeple' }]);
  });

  it('начисляет одно очко за изолированный сад без соседей при оценке', () => {
    const game = start();
    const tile = getTile(game, 'tile_CFFF-G');
    const { newBoard, newRM } = applyTileToBoardAndRM(new Map(),
      new RegionManager(createUnitRegistry(game.content.units)), tile, 0, 0, 0);
    const player = game.players[0];
    newBoard.set('0,0', withPlacedUnits(newBoard.get('0,0')!, [createPlacedUnit({
      playerId: player.id, color: player.color, featureId: 'garden', x: 50, y: 50,
    }, 'abbot')]));
    newRM.addUnit('0,0:garden', player.id, 'abbot');
    expect(buildCompletedRegion(newBoard, newRM, '0,0:garden')).toMatchObject({
      points: 1, isComplete: false, category: 'garden', winners: [player.id],
    });
  });

  it('отзывает сад с семью соседями за восемь очков при установке вдали', () => {
    const { game, monastery, state, recall } = startGarden();
    let turn = state;
    for (const [x, y] of surrounding.slice(0, -1)) {
      const north = y === -1 && x === 0;
      const drawnTile = north ? getTile(game, 'tile_CFFF') : monastery;
      turn = { ...turn, ...commit({ ...turn, drawnTile }, placeAt(x, y, north ? 180 : 0)) };
    }
    const result = commit(turn, placeAt(0, 2), recall);
    expect(result.regions).toMatchObject([{ reason: 'recall', category: 'garden', points: 8, isComplete: false }]);
    expect(result.players[0].inventory.abbot.available).toBe(1);
    expect(finalizeRegions(result.board, result.regionManager, result.players, game.content.scoreCategories).regions).toEqual([]);
  });

  it('сразу возвращает аббата с нового сада в уже окружённой клетке', () => {
    const game = start();
    const monastery = getTile(game, 'tile_FFFF-M');
    let board: TurnState['board'] = new Map();
    let regionManager = new RegionManager(createUnitRegistry(game.content.units));
    for (const [x, y] of [[0, 1], ...surrounding]) {
      const north = x === 0 && y === -1;
      const tile = north ? getTile(game, 'tile_CFFF') : monastery;
      ({ newBoard: board, newRM: regionManager } = applyTileToBoardAndRM(board, regionManager, tile, x, y, north ? 180 : 0));
    }
    const result = commit({ ...game, board, regionManager, drawnTile: getTile(game, 'tile_CFFF-G') }, placeAt(0, 0), garden);
    expect(result.regions.find(region => region.category === 'garden'))
      .toMatchObject({ reason: 'completion', isComplete: true, points: 9, winners: ['a'] });
    expect(getPlacedUnits(result.board.get('0,0'))).toEqual([]);
    expect(result.players[0].inventory.abbot.available).toBe(1);
    expect(result.players[0].pointsByCategory.garden).toBe(9);
  });

  it('считает занятый сад и монастырь на финале по отдельным категориям', () => {
    const { game, monastery, state } = startGarden();
    expect(applyMove(state, 'a', placeAt(1, 0), monk)).toMatchObject({ ok: false, error: 'NO_MEEPLES' });
    const turn = { ...state, currentTurn: 1, drawnTile: monastery };
    const result = commit(turn, placeAt(1, 0), monk);
    expect(result.regionManager.canPlaceUnit('1,0:monastery', 'meeple')).toBe(false);
    expect(result.regionManager.canPlaceUnit('1,0:monastery', 'abbot')).toBe(false);
    const final = finalizeRegions(result.board, result.regionManager, result.players, game.content.scoreCategories);
    expect(final.regions.map(({ category, points, reason }) => [category, points, reason])).toEqual([
      ['garden', 3, 'final'], ['monastery', 3, 'final'],
    ]);
    expect(final.players.map(player => player.pointsByCategory)).toMatchObject([
      { garden: 3, monastery: 0 }, { garden: 0, monastery: 3 },
    ]);
    expect(final.players.map(player => player.inventory.abbot.available)).toEqual([1, 1]);
  });
});
