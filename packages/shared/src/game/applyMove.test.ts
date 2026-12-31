/** Сценарные и генеративные проверки общей транзакции на реальных тайлах каталога. */
import { getPlacedUnits } from './placedUnits';
import { createUnitInventory, getUnitCount } from './unitInventory';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { WORLD_BOUNDS } from './constants';
import { PlaceTileSchema } from '../protocol/schemas';
import { applyMove } from './applyMove';
import { getAvailableActions, type MoveAction } from './moveActions';
import { finalizeRegions } from './applyRegions';
import { drawPlayableTile } from './deck';
import { initializeGame } from './initializeGame';
import { RegionManager } from './regionManager';
import { getRegionWinners } from './scoring';
import { getValidPlacementCells, getValidRotations, rotateFeatures } from './tileUtils';

const profiles = ['a', 'b'].map(id => ({ id, name: id, color: '#334455' }));
const start = (seed = 'regression', expansions: string[] = []) => initializeGame({
  config: { expansions }, players: profiles, seed, deriveGeometrySeed: value => value,
});
const initial = start();
const meepleAction = (featureId: string | null): MoveAction =>
  featureId === null ? { type: 'skip' } : { type: 'placeUnit', unitType: 'meeple', featureId };
const rotations = [0, 90, 180, 270] as const;
const semanticState = (state: Pick<typeof initial, 'board' | 'regionManager' | 'players'>) => ({
  board: [...state.board],
  regions: state.regionManager.serialize(),
  players: state.players,
});

describe('атомарный ход', () => {
  const cap = initial.deck.find(tile => tile.id === 'tile_FFRF-M')!;
  const east = { x: 1, y: 0, rotation: 90 } as const;
  const west = { x: -1, y: 0, rotation: 270 } as const;

  it.each([
    [east, 'z', null, 'NOT_YOUR_TURN'],
    [{ ...east, x: 0 }, 'a', null, 'CELL_OCCUPIED'],
    [{ ...east, x: 10 }, 'a', null, 'INVALID_PLACEMENT'],
    [{ ...east, x: 1.5 }, 'a', null, 'INVALID_PLACEMENT'],
    [{ ...east, rotation: 0 as const }, 'a', null, 'INVALID_PLACEMENT'],
    [east, 'a', 'missing', 'FEATURE_NOT_FOUND'],
  ] as const)('отклоняет %j без изменения снимка', (placement, playerId, featureId, code) => {
    const state = { ...start(), drawnTile: cap };
    const before = semanticState(state);
    expect(applyMove(state, playerId, placement, meepleAction(featureId))).toEqual({ ok: false, error: code });
    expect(semanticState(state)).toEqual(before);
    expect(state.drawnTile).toBe(cap);
  });

  it.each([
    { x: NaN }, { x: Infinity }, { y: -Infinity }, { x: 1.5 },
    { x: WORLD_BOUNDS.maxX + 1 }, { y: WORLD_BOUNDS.minY - 1 }, { rotation: 45 },
  ])('Shared и сетевая схема отклоняют недопустимое размещение %j', invalid => {
    const state = { ...start(), drawnTile: cap };
    const placement = { ...east, ...invalid };
    const before = semanticState(state);
    expect(PlaceTileSchema.safeParse(placement).success).toBe(false);
    // В рантайме некорректный поворот может прийти и от нетипизированного локального вызывающего кода.
    expect(Reflect.apply(applyMove, undefined, [state, 'a', placement, { type: 'skip' }])).toMatchObject({
      ok: false, error: 'INVALID_PLACEMENT',
    });
    expect(semanticState(state)).toEqual(before);
    expect(state.drawnTile).toBe(cap);
  });

  it('требует выданный тайл, свободного мипла и корректный спот', () => {
    const state = start();
    expect(applyMove(state, 'a', east, { type: 'skip' })).toMatchObject({ error: 'NO_TILE_DRAWN' });
    const noMeeples = state.players.map(player => ({ ...player, inventory: createUnitInventory(state.content.units, { meeple: 0 }) }));
    expect(applyMove({ ...state, players: noMeeples, drawnTile: cap }, 'a', east, meepleAction('road_s'))).toMatchObject({ error: 'NO_MEEPLES' });
    const broken = { ...cap, features: cap.features.map(f => ({ ...f, meepleSpot: { x: NaN, y: 0 } })) };
    expect(applyMove({ ...state, drawnTile: broken }, 'a', east, meepleAction('road_s'))).toMatchObject({ error: 'FEATURE_NOT_FOUND' });
  });

  it('проверяет занятость после объединения, затем закрывает дорогу и возвращает мипла', () => {
    const first = applyMove({ ...start(), drawnTile: cap }, 'a', east, meepleAction('road_s'));
    if (!first.ok) throw new Error(first.error);
    const state = { ...first, currentTurn: 1, drawnTile: cap };
    expect(getAvailableActions(state, 'b', west)).not.toContainEqual({
      type: 'placeUnit', unitType: 'meeple', featureId: 'road_s',
    });
    const before = semanticState(state);
    expect(applyMove(state, 'b', west, meepleAction('road_s'))).toMatchObject({ error: 'FEATURE_OCCUPIED' });
    expect(semanticState(state)).toEqual(before);

    const closed = applyMove(state, 'b', west, { type: 'skip' });
    if (!closed.ok) throw new Error(closed.error);
    expect(closed.regions).toHaveLength(1);
    expect(closed.regions[0]).toMatchObject({ type: 'road', points: 3, winners: ['a'] });
    expect(getPlacedUnits(closed.board.get('1,0'))[0]).toBeUndefined();
    expect(closed.regionManager.getMetadata('1,0:road_s')).toMatchObject({
      isComplete: true, isScored: true, unitCounts: new Map(), scoredUnitCounts: new Map([['meeple', new Map([['a', 1]])]]),
    });
    expect(closed.players[0]).toMatchObject({ score: 3, inventory: { meeple: { available: 7 } }, pointsByCategory: { road: 3 } });
  });

  it('возвращает только что размещённого мипла, но сохраняет его для презентации', () => {
    const first = applyMove({ ...start(), drawnTile: cap }, 'a', east, { type: 'skip' });
    if (!first.ok) throw new Error(first.error);
    const closed = applyMove({ ...first, currentTurn: 1, drawnTile: cap }, 'b', west, meepleAction('road_s'));
    if (!closed.ok) throw new Error(closed.error);
    expect(getPlacedUnits(closed.placedTile)[0]).toMatchObject({ playerId: 'b' });
    expect(getPlacedUnits(closed.board.get('-1,0'))[0]).toBeUndefined();
    expect(closed.regions[0].meeples).toMatchObject([{ tileKey: '-1,0', playerId: 'b' }]);
    expect(closed.players[1]).toMatchObject({ score: 3, inventory: { meeple: { available: 7 } } });
  });

  it('окончательно оценивает открытую дорогу и монастырь, сохраняя их незавершённость', () => {
    const first = applyMove({ ...start(), drawnTile: cap }, 'a', east, meepleAction('road_s'));
    if (!first.ok) throw new Error(first.error);
    const monastery = initial.deck.find(tile => tile.id === 'tile_FFFF-M')!;
    const second = applyMove({ ...first, currentTurn: 1, drawnTile: monastery }, 'b', { x: 2, y: 0, rotation: 0 }, meepleAction('monastery'));
    if (!second.ok) throw new Error(second.error);
    const final = finalizeRegions(second.board, second.regionManager, second.players, initial.content.scoreCategories);
    expect(final.regions.map(region => [region.type, region.points])).toEqual([['road', 2], ['monastery', 2]]);
    for (const region of final.regions) {
      expect(final.regionManager.getMetadata(region.rootKey)).toMatchObject({ isScored: true, isComplete: false });
    }
    const replay = finalizeRegions(final.board, final.regionManager, final.players, initial.content.scoreCategories);
    expect(replay.regions).toEqual([]);
    expect(semanticState(replay)).toEqual(semanticState(final));
  });
});

describe('свойства базовой игры', () => {
  it('повороты сохраняют топологию, споты и щиты', () => {
    fc.assert(fc.property(fc.constantFrom(...initial.content.tiles), tile => {
      let features = tile.features;
      for (let step = 0; step < 4; step++) {
        features = rotateFeatures(features, 90);
        expect(features.map(f => [f.id, f.type, f.hasShield])).toEqual(tile.features.map(f => [f.id, f.type, f.hasShield]));
        expect(features.flatMap(f => f.ports).every(port => Number.isInteger(port) && port >= 0 && port < 12)).toBe(true);
      }
      expect(features.map(f => [...f.ports].sort())).toEqual(tile.features.map(f => [...f.ports].sort()));
    }), { numRuns: 120 });
  });

  it('отклонённые команды не меняют исходное состояние или тайл', () => {
    fc.assert(fc.property(fc.constantFrom(...initial.deck), fc.integer({ min: 2, max: 30 }), fc.constantFrom(...rotations),
      (drawnTile, distance, rotation) => {
        const state = { ...start(), drawnTile };
        const before = semanticState(state);
        expect(applyMove(state, 'a', { x: distance, y: -distance, rotation }, { type: 'skip' }).ok).toBe(false);
        expect(semanticState(state)).toEqual(before);
        expect(state.drawnTile).toBe(drawnTile);
      }), { numRuns: 120 });
  });

  it('связность DSU и история миплов устойчивы к порядку объединения', () => {
    fc.assert(fc.property(fc.array(fc.tuple(fc.nat(7), fc.nat(7)), { maxLength: 25 }), edges => {
      const expected = Array.from({ length: 8 }, (_, id) => id);
      for (const [a, b] of edges) {
        const old = expected[b];
        for (let i = 0; i < expected.length; i++) if (expected[i] === old) expected[i] = expected[a];
      }
      for (const order of [edges, [...edges].reverse()]) {
        const rm = new RegionManager();
        expected.forEach((_, id) => {
          rm.makeSet(String(id), 'road');
          rm.addUnit(String(id), 'a', 'meeple');
        });
        for (const [a, b] of order) rm.union(String(a), String(b));
        expected.forEach((group, id) => {
          const meta = rm.getMetadata(String(id))!;
          const members = expected.flatMap((candidate, key) => candidate === group ? [String(key)] : []);
          expect([...meta.featureKeys].sort()).toEqual(members);
          expect(meta.unitCounts.get('meeple')?.get('a')).toBe(members.length);
        });
      }
    }), { numRuns: 120 });
  });

  it('большинство инвариантно к порядку владельцев и возвращает все совпадения', () => {
    fc.assert(fc.property(fc.array(fc.nat(5), { minLength: 1, maxLength: 8 }), counts => {
      const entries = counts.map((count, i) => [String(i), count] as const);
      const maximum = Math.max(...counts);
      const winners = counts.flatMap((count, i) => count === maximum && count ? [String(i)] : []);
      expect(getRegionWinners(new Map(entries)).sort()).toEqual(winners);
      expect(getRegionWinners(new Map([...entries].reverse())).sort()).toEqual(winners);
    }), { numRuns: 120 });
  });

  function simulate(seed: string, choices: number[], expansions: string[] = []) {
    let { board, regionManager, players, deck, content } = start(seed, expansions);
    const check = () => {
      const active = [...board.values()].flatMap(getPlacedUnits);
      for (const player of players) {
        expect(player.score).toBe(Object.values(player.pointsByCategory).reduce((sum, p) => sum + p, 0));
        expect(getUnitCount(player.inventory, 'meeple')).toBeGreaterThanOrEqual(0);
        expect(getUnitCount(player.inventory, 'meeple') + active.filter(m => m.playerId === player.id).length)
          .toBe(content.units.find(unit => unit.id === 'meeple')?.initialCount);
      }
      const snapshot = regionManager.serialize();
      const byRoot = new Map<string, Record<string, number>>();
      for (const [tileKey, tile] of board) {
        const meeple = getPlacedUnits(tile)[0];
        if (!meeple) continue;
        const root = regionManager.find(`${tileKey}:${meeple.featureId}`);
        if (!root || snapshot.metadata[root]?.isScored !== false) throw new Error('Мипл вне активного региона');
        const counts = byRoot.get(root) ?? {};
        counts[meeple.playerId] = (counts[meeple.playerId] ?? 0) + 1;
        byRoot.set(root, counts);
      }
      for (const [root, meta] of Object.entries(snapshot.metadata)) {
        expect(meta.unitCounts.meeple ?? {}).toEqual(byRoot.get(root) ?? {});
      }
      expect(RegionManager.deserialize(JSON.parse(JSON.stringify(snapshot))).serialize()).toEqual(snapshot);
    };

    for (const [index, choice] of choices.entries()) {
      const { drawnTile, newDeck } = drawPlayableTile(deck, board);
      if (!drawnTile) break;
      const cells = [...getValidPlacementCells(drawnTile, board)];
      const [x, y] = cells[choice % cells.length].split(',').map(Number);
      const valid = getValidRotations(drawnTile, board, x, y);
      const rotation = valid[choice % valid.length];
      const currentTurn = index % players.length;
      const state = { board, regionManager, players, currentTurn, drawnTile };
      const { id: playerId } = players[currentTurn];
      const placement = { x, y, rotation };
      const actions = getAvailableActions(state, playerId, placement);
      const action = actions[(choice + 1) % actions.length];
      const result = applyMove(state, playerId, placement, action);
      if (!result.ok) throw new Error(result.error);
      ({ board, regionManager, players } = result);
      deck = newDeck;
      check();
    }
    ({ board, regionManager, players } = finalizeRegions(board, regionManager, players, content.scoreCategories));
    check();
    const final = semanticState({ board, regionManager, players });
    const repeated = finalizeRegions(board, regionManager, players, content.scoreCategories);
    expect(repeated.regions).toEqual([]);
    expect(semanticState(repeated)).toEqual(final);
    return { ...final, deck };
  }

  it('одинаковые партии детерминированы и сохраняют инварианты после каждого хода', () => {
    fc.assert(fc.property(fc.string({ minLength: 1 }), fc.array(fc.nat(99), { minLength: 4, maxLength: 17 }),
      (seed, choices) => { expect(simulate(seed, choices)).toEqual(simulate(seed, choices)); }), { numRuns: 40 });
  });

  it('фиксирует результат полной базовой партии с семью миплами', () => {
    const choices = Array.from({ length: 72 }, (_, turn) => (turn * 31 + 17) % 97);
    const result = simulate('unit-inventory-baseline', choices);
    // Контрольный снимок описывает результат партии без привязки к формату DSU.
    expect({
      placed: result.board.length,
      remaining: result.deck.length,
      active: result.board.filter(([, tile]) => getPlacedUnits(tile).length > 0).length,
      players: result.players.map(({ id, score, inventory, pointsByCategory }) =>
        ({ id, score, meepleReserve: getUnitCount(inventory, 'meeple'), pointsByCategory })),
    }).toMatchInlineSnapshot(`
      {
        "active": 0,
        "placed": 72,
        "players": [
          {
            "id": "a",
            "meepleReserve": 7,
            "pointsByCategory": {
              "city": 31,
              "monastery": 6,
              "road": 12,
            },
            "score": 49,
          },
          {
            "id": "b",
            "meepleReserve": 7,
            "pointsByCategory": {
              "city": 7,
              "monastery": 11,
              "road": 10,
            },
            "score": 28,
          },
        ],
        "remaining": 0,
      }
    `);
    const farmers = simulate('unit-inventory-baseline', choices, ['farmers']);
    expect(farmers.players.map(({ score, pointsByCategory }) => ({ score, pointsByCategory }))).toEqual([
      { score: 31, pointsByCategory: { city: 18, field: 3, monastery: 0, road: 10 } },
      { score: 28, pointsByCategory: { city: 9, field: 12, monastery: 0, road: 7 } },
    ]);
  });
});
