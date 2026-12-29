/** Регрессии состава партии, предварительного размещения, снимков и финального подсчёта. */
import { getPlacedUnits } from '@fiefdom/shared/game/placedUnits';
import { createUnitInventory, getUnitCount } from '@fiefdom/shared/game/unitInventory';
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createContentRegistry } from '@fiefdom/shared/content/contentRegistry';
import { contentRegistry } from '@fiefdom/shared/content/registry';
import { resolveGameContent } from '@fiefdom/shared/content/resolveGameContent';
import { createDeck, drawPlayableTile, takeStartTile } from '@fiefdom/shared/game/deck';
import { initializeGame } from '@fiefdom/shared/game/initializeGame';
import { applyTileToBoardAndRM, getValidPlacementCells } from '@fiefdom/shared/game/tileUtils';
import { RegionManager } from '@fiefdom/shared/game/regionManager';
import type { TileInstance } from '@fiefdom/shared/game/types';
import { createUnitRegistry, unitRegistry } from '@fiefdom/shared/game/unitRegistry';
import { CreateRoomSchema } from '@fiefdom/shared/protocol/schemas';
import { ServerGameState } from '../../../server/src/state/ServerGameState';
import { applyServerState } from '@/network/stateSync/applyServerState';
import { getBundle } from '@/assets/tileGeometry';
import { countPendingUnitReturns } from './slices/presentationSlice';
import { deserializeGameState, getSaveMeta, SAVE_KEYS, serializeGameState } from './gameSaveManager';
import { applyMove } from '@fiefdom/shared/game/applyMove';
import { getVirtualDeck } from './deckUtils';
import { useGameStore } from './useGameStore';

const config = { expansions: [] };
const base = contentRegistry.getExpansion('base')!;
const profiles = [
  { id: 'a', name: 'Аня', color: '#b85045' },
  { id: 'b', name: 'Борис', color: '#5183bd' },
];

function fixture(id: string) {
  return {
    id, name: id, version: '1', description: '',
    pieces: {},
    tiles: [{ ...base.tiles[0], id: `tile_${id}` }],
  };
}

function signature(tiles: readonly TileInstance[]): string {
  return createHash('sha256').update(JSON.stringify(tiles.map(tile => [tile.id, tile.geometrySeed]))).digest('hex');
}

afterEach(() => {
  useGameStore.getState().resetScoreAnimations();
  useGameStore.setState(useGameStore.getInitialState(), true);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('каталог и конфигурация партии', () => {
  it('загружает 72 физических тайла, стартовый тайл и семь миплов из базового набора', () => {
    const content = resolveGameContent(config);
    expect(content.expansions).toEqual([{ id: 'base', version: '3.0.0' }]);
    expect(content.tiles.reduce((sum, tile) => sum + tile.quantity, 0)).toBe(72);
    const gardens = content.tiles.filter(tile => tile.garden);
    expect(gardens).toHaveLength(8);
    const gameplayFeatures = (tile: (typeof gardens)[number]) =>
      tile.features.map(feature => ({ ...feature, depth: undefined }));
    for (const tile of gardens) {
      expect(tile.quantity).toBe(1);
      const baseTile = content.tiles.find(base => base.id === tile.id.slice(0, -2));
      expect(baseTile).toBeDefined();
      expect(gameplayFeatures(tile)).toEqual(gameplayFeatures(baseTile!));
    }
    expect(content.startTileId).toBe('tile_CRFR');
    expect(content.tiles.some(tile => tile.id === content.startTileId)).toBe(true);
    expect(content.units).toMatchObject([{ id: 'meeple', initialCount: 7 }]);
  });

  it('использует порядок регистрации, поддерживает набор без тайлов и изолирует партии', () => {
    const forest = fixture('forest');
    const meadow = fixture('meadow');
    const figures = { ...fixture('figures'), tiles: [], pieces: { scout: 1 } };
    const meeple = unitRegistry.getUnit('meeple')!;
    const units = createUnitRegistry([meeple, { ...meeple, id: 'scout', expansionId: 'figures' }]);
    const registry = createContentRegistry([base, forest, meadow, figures], units);
    const first = resolveGameContent({ expansions: ['meadow', 'figures', 'forest'] }, registry);
    const second = resolveGameContent({ expansions: ['figures', 'forest', 'meadow'] }, registry);
    const third = resolveGameContent({ expansions: ['meadow'] }, registry);
    expect(first).toEqual(second);
    expect(first.tiles).not.toBe(second.tiles);
    expect(first.tiles.slice(-2).map(tile => tile.id)).toEqual(['tile_forest', 'tile_meadow']);
    expect(first.units.map(({ id, initialCount }) => [id, initialCount])).toEqual([['meeple', 7], ['scout', 1]]);
    expect(first.units.map(({ id, initialCount }) => [id, initialCount])).toEqual([['meeple', 7], ['scout', 1]]);
    expect(third.expansions.map(set => set.id)).toEqual(['base', 'meadow']);
    expect(third.units.map(({ id, initialCount }) => [id, initialCount])).toEqual([['meeple', 7]]);
    expect(third.units.map(({ id }) => id)).toEqual(['meeple']);
    forest.tiles[0].id = 'edited';
    expect(registry.getTileDefinition('tile_forest')?.id).toBe('tile_forest');
    expect(Object.isFrozen(first.tiles[0].features[0].ports)).toBe(true);
  });

  it('отклоняет повторы, занятые порты, неверные ссылки, количества и параметры', () => {
    const extra = fixture('extra');
    const tile = extra.tiles[0];
    const feature = tile.features[0];
    expect(() => createContentRegistry([base, extra, extra])).toThrow(/ID набора.*extra/);
    expect(() => createContentRegistry([base, { ...extra, tiles: [base.tiles[0]] }])).toThrow(/extra.*tile_CCCC-S.*id/);
    const invalidTiles = [
      { data: { ...tile, quantity: 0 }, error: /quantity/ },
      { data: { ...tile, features: [feature, feature] }, error: /ID фичи/ },
      { data: { ...tile, features: [{ ...feature, ports: [12] }] }, error: /ports/ },
      { data: { ...tile, features: [{ ...feature, ports: [1, 1] }] }, error: /порт 1 уже занят/ },
      { data: { ...tile, features: [{ ...feature, adjacentCities: ['missing'] }] }, error: /adjacentCities/ },
      { data: { ...tile, features: [{ ...feature, meepleSpot: { x: 51, y: 0 } }] }, error: /meepleSpot.x/ },
    ];
    for (const { data, error } of invalidTiles) {
      expect(() => createContentRegistry([base, { ...extra, tiles: [data] }])).toThrow(error);
    }
    expect(() => createContentRegistry([{ ...base, setup: undefined }])).toThrow(/setup.startTileId/);
    expect(() => createContentRegistry([{ ...base, setup: { startTileId: 'missing' } }])).toThrow(/missing/);
    expect(() => createContentRegistry([base, { ...extra, pieces: { scout: -1 } }])).toThrow(/pieces.scout/);
    expect(() => createContentRegistry([base, { ...extra, rules: {} }])).toThrow(/rules/);
  });

  it('отклоняет неизвестные наборы, дубли и несовместимые настройки', () => {
    const extra = fixture('extra');
    const start = { ...fixture('start'), setup: { startTileId: 'tile_start' } };
    const registry = createContentRegistry([base, extra, start]);
    expect(() => resolveGameContent({ expansions: ['missing'] }, registry)).toThrow(/Неизвестный набор.*missing/);
    expect(() => resolveGameContent({ expansions: ['extra', 'extra'] }, registry)).toThrow(/уже включён/);
    expect(() => resolveGameContent({ expansions: ['base'] }, registry)).toThrow(/уже включён/);
    expect(() => createContentRegistry([base, { ...extra, pieces: { meeple: 1 } }])).toThrow(/фигурок «meeple»/);
    expect(() => resolveGameContent({ expansions: ['start'] }, registry)).toThrow(/стартовую конфигурацию/);
  });

  it('требует явную конфигурацию при создании комнаты', () => {
    const settings = { isPrivate: false, maxPlayers: 2, timeControl: { baseSeconds: 300, incrementSeconds: 3 } };
    expect(CreateRoomSchema.safeParse({ playerName: 'Аня', settings: { ...settings, gameConfig: config } }).success).toBe(true);
    expect(CreateRoomSchema.safeParse({ playerName: 'Аня', settings }).success).toBe(false);
    for (const expansions of [['base'], ['missing'], ['missing', 'missing'], [123]]) {
      expect(CreateRoomSchema.safeParse({ playerName: 'Аня', settings: { ...settings, gameConfig: { expansions } } }).success).toBe(false);
    }
  });
});

describe('начало партии и детерминированность', () => {
  // Подписи пар [ID, зерно] для базовой колоды с восемью садами.
  it.each([
    ['party-a', 'd80c0e6aaa8ae947cab809c4c39152f8b593f001ffb1969e472b291eaabe5c0e', 'a3f09d908609067bda64998126eec6e2c1580e67f6a2d30bfbe014dbc5b7b39b'],
    ['party-b', '589c5df3773b13d781d9a81a5bb653fcf97b8f5b0a0ce09f2bfb6073f3ce9d1e', '563da4494c6956bae0a119b7d907d96dc60d7fb89af5c8686c63074c4fed478d'],
    ['party-save', '796522d1621b86f6d65ab5b4320acc6661c200bb0e8410a823f40e711271d590', '163c71b7cc2eca032d33d1035d52eb89b5508d3bf13788b0d1715ffc48f85c19'],
  ])('сохраняет порядок и зерно для %s в локальной и серверной партии', (seed, local, hmac) => {
    const content = resolveGameContent(config);
    const deck = createDeck(content.tiles, seed, value => value);
    expect(signature(deck)).toBe(local);
    expect(deck.every(tile => !('quantity' in tile))).toBe(true);
    const startIndex = deck.findIndex(tile => tile.id === content.startTileId);
    expect(takeStartTile(deck, content.startTileId).startTile).toBe(deck[startIndex]);
    expect(() => takeStartTile(deck, 'missing')).toThrow(/стартового тайла.*missing/);

    const server = new ServerGameState();
    server.initialize(profiles, config, seed);
    const start = server.board.get('0,0')!;
    expect(start.geometrySeed).toBeDefined();
    if (!start.geometrySeed) throw new Error('В тестовой партии отсутствует зерно старта');
    const fullDeck = [...server.deck];
    fullDeck.splice(startIndex, 0, { id: start.templateId, geometrySeed: start.geometrySeed, features: start.features });
    expect(signature(fullDeck)).toBe(hmac);
  });

  it('регистрирует старт и создаёт независимые доску, регионы и игроков', () => {
    const options = { config, players: profiles, seed: 'party-a', deriveGeometrySeed: (value: string) => value };
    const first = initializeGame(options);
    const next = initializeGame(options);
    expect(first.totalTiles).toBe(72);
    expect(first.deck).toHaveLength(71);
    expect(first.board.size).toBe(1);
    const tile = first.board.get('0,0')!;
    expect(tile).toMatchObject({ templateId: 'tile_CRFR', x: 0, y: 0, rotation: 0 });
    expect(tile.derivedPorts).toHaveLength(12);
    for (const feature of tile.features) expect(first.regionManager.find(`0,0:${feature.id}`)).toBeDefined();
    expect(first.currentTurn).toBe(0);
    expect(first.drawnTile).toBeNull();
    expect(first.players).toMatchObject(profiles.map(profile => ({
      ...profile, score: 0, inventory: createUnitInventory(first.content.units), pointsByCategory: { road: 0, city: 0, monastery: 0 },
    })));
    first.board.clear();
    first.players[0].score = 1;
    expect(next.board.size).toBe(1);
    expect(next.players[0].score).toBe(0);
    expect(next.regionManager).not.toBe(first.regionManager);
  });

  it('оставляет непригодный верхний тайл на месте при выдаче следующего пригодного', () => {
    const content = resolveGameContent(config);
    const deck = createDeck(content.tiles, 'party-a', value => value);
    const city = deck.find(tile => tile.id === 'tile_CCCC-S')!;
    const monastery = deck.find(tile => tile.id === 'tile_FFFF-M')!;
    const { newBoard } = applyTileToBoardAndRM(new Map(), new RegionManager(), city, 0, 0, 0);
    const candidates = [city, monastery];
    expect(drawPlayableTile(candidates, newBoard)).toEqual({ drawnTile: city, newDeck: [monastery] });
    expect(candidates).toEqual([city, monastery]);
  });

  it('показывает возможный остаток по составу партии, вычитая доску и тайл в руке', () => {
    const game = initializeGame({ config, players: profiles, seed: 'party-a', deriveGeometrySeed: value => value });
    const definitions = game.content.tiles.filter(tile => tile.id === game.content.startTileId);
    const drawnTile = game.deck.find(tile => tile.id === game.content.startTileId)!;
    expect(getVirtualDeck(definitions, game.board, drawnTile)).toEqual([{ definition: definitions[0], remaining: 2 }]);
  });
});

describe('границы восстановления партии', () => {
  it('пропускает выбор фигурки автоматически, если дорога занята, а фермеры недоступны', () => {
    vi.useFakeTimers();
    const store = useGameStore.getState();
    store.initGame(profiles, config);
    const state = useGameStore.getState();
    const cap = state.deck.find(tile => tile.id === 'tile_FFRF-M')!;
    const road = state.deck.find(tile => tile.id === 'tile_RFRF')!;
    const claimed = applyMove({ ...state, drawnTile: cap }, 'a', { x: 1, y: 0, rotation: 90 },
      { type: 'placeUnit', unitType: 'meeple', featureId: 'road_s' });
    if (!claimed.ok) throw new Error(claimed.error);
    useGameStore.setState({ ...claimed, phase: 'placeTile', drawnTile: road, currentTurn: 1 });
    store.startPreview(-1, 0);
    expect(useGameStore.getState().previewTile).not.toBeNull();
    store.confirmPreview();
    expect(useGameStore.getState()).toMatchObject({ unitActionDraft: null, currentTurn: 0 });
    expect(useGameStore.getState().board.has('-1,0')).toBe(true);
    expect(getPlacedUnits(useGameStore.getState().board.get('-1,0'))).toEqual([]);
  });

  it('восстанавливает фермера и выключенную подсветку, проверяя разрешения сохранённого состава', () => {
    const config = { expansions: ['farmers', 'abbots'], showRegions: false };
    const store = useGameStore.getState();
    store.initGame(profiles, config);
    const state = useGameStore.getState();
    const drawnTile = state.deck.find(tile => tile.id === 'tile_FFRF-M')!;
    const field = drawnTile.features.find(({ type }) => type === 'field')!;
    const result = applyMove({ ...state, drawnTile }, 'a', { x: 1, y: 0, rotation: 90 },
      { type: 'placeUnit', unitType: 'meeple', featureId: field.id });
    if (!result.ok || !state.content) throw new Error('Не удалось подготовить сохранение с фермером');
    const saved = serializeGameState({ ...state, ...result, content: state.content, phase: 'startTurn' });
    const restored = deserializeGameState(JSON.parse(JSON.stringify(saved)));
    expect(restored.showRegions).toBe(false);
    expect(restored.content.expansions.map(({ id }) => id)).toEqual(['base', 'farmers', 'abbots']);
    expect(restored.players[0]).toMatchObject({ pointsByCategory: { field: 0, garden: 0 }, inventory: { meeple: { available: 6 } } });
    expect(getPlacedUnits(restored.board.get('1,0'))).toEqual(getPlacedUnits(result.placedTile));
    expect(restored.regionManager.canPlaceUnit(`1,0:${field.id}`, 'meeple')).toBe(false);
    expect(() => deserializeGameState({ ...saved, expansions: saved.expansions.filter(({ id }) => id !== 'farmers') }))
      .toThrow(/цель фигурки/);
  });

  it('восстанавливает сетевой отзыв из полного снимка посреди показа', () => {
    vi.useFakeTimers();
    const server = new ServerGameState();
    server.initialize(profiles, { expansions: ['abbots'] }, 'abbot-reconnect');
    const garden = server.deck.find(tile => tile.id === 'tile_CFFF-G')!;
    const monasteries = server.deck.filter(tile => tile.id === 'tile_FFFF-M');
    server.deck = [...monasteries.slice(0, 3), garden];
    expect(server.drawTile()).toBe(true);
    expect(server.commitMove('a', { x: 0, y: 1, rotation: 90 }, { type: 'placeUnit', unitType: 'abbot', featureId: 'garden' }).ok).toBe(true);
    const [unit] = getPlacedUnits(server.board.get('0,1'));
    server.nextTurn();
    expect(server.drawTile()).toBe(true);
    expect(server.commitMove('b', { x: 0, y: 2, rotation: 0 }, { type: 'placeUnit', unitType: 'abbot', featureId: 'monastery' }).ok).toBe(true);
    server.nextTurn();
    expect(server.drawTile()).toBe(true);
    const snapshot = () => JSON.parse(JSON.stringify(server.serializeForPlayer('b', server.serializePublic(null))));
    useGameStore.setState({ roomId: 'room', playerId: 'b' });
    expect(applyServerState(snapshot())).toBe(true);
    expect(getPlacedUnits(useGameStore.getState().board.get('0,1'))).toEqual([unit]);

    const result = server.commitMove('a', { x: -1, y: 1, rotation: 0 }, { type: 'recallUnit', tileKey: '0,1', unitId: unit.id });
    if (!result.ok) throw new Error(result.error);
    server.revision++;
    const after = snapshot();
    expect(applyServerState(after, { kind: 'move', playerId: 'a', placedTile: result.placedTile, regions: result.regions })).toBe(true);
    expect(useGameStore.getState()).toMatchObject({
      phase: 'endTurn', pendingScore: { a: 4 }, pendingCategories: { a: { garden: 4 } },
      ghostMeeples: [{ unitId: unit.id, unitType: 'abbot', tileKey: '0,1' }],
    });
    expect(countPendingUnitReturns(useGameStore.getState().ghostMeeples).get('a')?.get('abbot')).toBe(1);

    expect(applyServerState(after)).toBe(true);
    vi.runAllTimers();
    const restored = useGameStore.getState();
    expect(restored).toMatchObject({
      phase: 'endTurn', drawnTile: null, pendingScore: {}, pendingCategories: {}, ghostMeeples: [],
    });
    expect(restored.players[0]).toMatchObject({ score: 4, pointsByCategory: { garden: 4 }, inventory: { abbot: { available: 1 } } });
    expect(getPlacedUnits(restored.board.get('0,1'))).toEqual([]);
    expect(restored.regionManager.getMetadata('0,1:garden')).toMatchObject({ isScored: true, isComplete: false, points: 4 });
    expect(getPlacedUnits(restored.board.get('0,2'))).toMatchObject([{ unitType: 'abbot', playerId: 'b' }]);

    const connectToServer = vi.fn();
    useGameStore.setState({ connectToServer });
    const incompatible = { ...after, expansions: [{ id: 'base', version: '3.0.0' }, { id: 'abbots', version: 'wrong' }] };
    expect(applyServerState(incompatible)).toBe(false);
    expect(useGameStore.getState().phase).toBe('lobby');
    expect(connectToServer).toHaveBeenCalledOnce();
  });

  it.each([false, true])('продолжает локальное сохранение до и после отзыва, последний ход: %s', async lastMove => {
    vi.useFakeTimers();
    const files = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => files.get(key) ?? null,
      setItem: (key: string, value: string) => files.set(key, value),
      removeItem: (key: string) => files.delete(key),
    });
    const store = useGameStore.getState();
    store.initGame(profiles, { expansions: ['abbots'] });
    const deck = useGameStore.getState().deck;
    const garden = deck.find(tile => tile.id === 'tile_CFFF-G')!;
    const monasteries = deck.filter(tile => tile.id === 'tile_FFFF-M');
    useGameStore.setState({ deck: [...monasteries.slice(0, lastMove ? 2 : 3), garden] });
    const place = (x: number, y: number, featureId: string) => {
      store.startPreview(x, y);
      store.confirmPreview();
      if (featureId === 'garden') expect(useGameStore.getState().unitActionDraft?.unitType).toBe('meeple');
      else store.selectUnitType('abbot');
      store.selectUnitAction({ type: 'placeUnit', unitType: 'abbot', featureId }, { x: 50, y: 50 });
      expect(useGameStore.getState().unitActionDraft).toMatchObject({
        unitType: 'abbot', selected: { type: 'placeUnit', unitType: 'abbot', featureId },
      });
      store.confirmUnitAction();
    };
    store.drawTile();
    place(0, 1, 'garden');
    store.drawTile();
    place(0, 2, 'monastery');
    store.drawTile();
    const before = JSON.parse(files.get(SAVE_KEYS.LOCAL)!);
    expect(before).toMatchObject({ phase: 'placeTile', currentTurn: 0 });
    expect(before.players[0].inventory.abbot).toBe(0);
    expect(() => deserializeGameState({
      ...before, board: { ...before.board, '0,1': { ...before.board['0,1'], gardenCenter: { x: 0, y: 0 } } },
    })).toThrow(/Центр сада/);
    expect(() => deserializeGameState({
      ...before, regionManager: { ...before.regionManager, parent: { ...before.regionManager.parent, '0,1:garden': '0,0:city_n' } },
    })).toThrow(/регион сада/);
    expect(store.loadLocalGame()).toBe(true);
    const [unit] = getPlacedUnits(useGameStore.getState().board.get('0,1'));
    const recall = { type: 'recallUnit', tileKey: '0,1', unitId: unit.id } as const;
    store.startPreview(-1, 1);
    store.confirmPreview();
    store.selectUnitAction(recall);
    expect(useGameStore.getState().unitActionDraft).toMatchObject({ unitType: 'abbot', selected: recall });
    store.confirmUnitAction();
    expect(useGameStore.getState().phase).toBe('endTurn');
    const accepted = JSON.parse(files.get(SAVE_KEYS.LOCAL)!);
    expect(accepted).toMatchObject({ phase: 'endTurn', drawnTile: null });
    expect(accepted.players[0]).toMatchObject({ score: 4, pointsByCategory: { garden: 4 }, inventory: { abbot: 1 } });
    expect(store.loadLocalGame()).toBe(true);
    await vi.runAllTimersAsync();
    expect(useGameStore.getState()).toMatchObject({
      phase: lastMove ? 'gameOver' : 'startTurn', currentTurn: 1, ghostMeeples: [], pendingCategories: {},
      players: [{ score: 4, pointsByCategory: { garden: 4 }, inventory: { abbot: { available: 1 } } },
        { score: lastMove ? 3 : 0, inventory: { abbot: { available: lastMove ? 1 : 0 } } }],
    });
    expect(getPlacedUnits(useGameStore.getState().board.get('0,1'))).toEqual([]);
    if (lastMove) expect(files.has(SAVE_KEYS.LOCAL)).toBe(false);
    else {
      store.drawTile();
      expect(useGameStore.getState()).toMatchObject({ phase: 'placeTile', currentTurn: 1 });
    }
  });

  it('сохраняет только совместимую цель при смене типа и отменяет выбор повторным нажатием', () => {
    const game = initializeGame({ config, players: profiles, seed: 'unit-choice', deriveGeometrySeed: seed => seed });
    const drawnTile = game.deck.find(tile => tile.id === 'tile_FFRF-M')!;
    const meeple = unitRegistry.getUnit('meeple')!;
    const keeper = {
      ...meeple, id: 'keeper', expansionId: 'test',
      rules: { ...meeple.rules, placement: { featureTypes: ['monastery'], requiresEmptyRegion: true } },
    } as const;
    const regionManager = RegionManager.deserialize(game.regionManager.serialize(), createUnitRegistry([meeple, keeper]));
    const inventory = createUnitInventory([{ id: 'meeple', initialCount: 8 }, { id: keeper.id, initialCount: 1 }]);
    useGameStore.setState({
      ...game, drawnTile, regionManager, roomId: null, phase: 'placeTile',
      players: game.players.map(player => ({ ...player, inventory })),
    });
    const store = useGameStore.getState();
    const units = () => getPlacedUnits(useGameStore.getState().board.get('1,0'));
    const spot = { x: 50, y: 50 };
    const road = { type: 'placeUnit', unitType: 'meeple', featureId: 'road_s' } as const;
    const monastery = { ...road, featureId: 'monastery' };
    store.startPreview(1, 0);
    store.confirmPreview();
    store.selectUnitAction(road, spot);
    expect(units()).toMatchObject([{ unitType: 'meeple', isTemporary: true }]);
    store.selectUnitType(keeper.id);
    expect(units()).toEqual([]);
    expect(useGameStore.getState().unitActionDraft?.selected).toBeNull();
    store.selectUnitType('meeple');
    store.selectUnitAction(monastery, spot);
    store.selectUnitType(keeper.id);
    expect(units()).toMatchObject([{ unitType: keeper.id, featureId: 'monastery', isTemporary: true }]);
    const keeperAction = { ...monastery, unitType: keeper.id };
    expect(useGameStore.getState().unitActionDraft?.selected).toEqual(keeperAction);
    store.selectUnitAction(keeperAction, spot);
    expect(units()).toEqual([]);
    expect(useGameStore.getState().players[0].inventory).toBe(inventory);
    store.selectUnitAction(keeperAction, spot);
    store.rollbackMove();
    expect(useGameStore.getState()).toMatchObject({ phase: 'placeTile', unitActionDraft: null, drawnTile });
    expect(useGameStore.getState().board).toBe(game.board);
  });

  it('передаёт состав и приватный тайл только его владельцу, отвергает несовместимый снимок', () => {
    const server = new ServerGameState();
    server.initialize(profiles, config, 'private-test-seed');
    expect(server.drawTile()).toBe(true);
    const common = server.serializePublic(null);
    const spectator = server.serializeForPlayer('b', common);
    const own = server.serializeForPlayer('a', common);
    expect(spectator.drawnTile).toBeNull();
    expect(own.drawnTile).toEqual(server.drawnTile);
    expect(own.expansions).toEqual([{ id: 'base', version: '3.0.0' }]);
    expect(own).not.toHaveProperty('deck');
    expect(JSON.stringify(own)).not.toContain('private-test-seed');
    expect(applyServerState(own)).toBe(true);
    expect(own.players[0]).toMatchObject({ inventory: { meeple: 7 } });
    expect(own.players[0]).not.toHaveProperty('meepleCount');
    expect(useGameStore.getState().players[0].inventory).toEqual({ meeple: { available: 7, initialCount: 7 } });
    expect(useGameStore.getState().content?.expansions).toEqual(own.expansions);
    const restoredStart = useGameStore.getState().board.get('0,0')!;
    expect(restoredStart.geometrySeed).toBe(server.board.get('0,0')?.geometrySeed);
    expect(getBundle(restoredStart.templateId, restoredStart.geometrySeed)?.geometrySeed).toBe(restoredStart.geometrySeed);
    const connectToServer = vi.fn();
    useGameStore.setState({ connectToServer });
    expect(applyServerState({ ...own, expansions: [{ id: 'base', version: 'wrong' }] })).toBe(false);
    expect(useGameStore.getState().phase).toBe('lobby');
    expect(useGameStore.getState().content).toBeNull();
    expect(connectToServer).toHaveBeenCalledOnce();

    server.initialize(profiles, config, 'private-test-seed');
    expect(server.drawnTile).toBeNull();
    expect(server.deck).toHaveLength(71);
  });

  it('сохраняет примерку и выбранного мипла при повторном снимке того же открытого хода', () => {
    const server = new ServerGameState();
    server.initialize(profiles, config, 'preview-sync');
    server.deck = server.deck.filter(tile => tile.id === 'tile_FFRF-M');
    expect(server.drawTile()).toBe(true);
    const snapshot = () => server.serializeForPlayer('a', server.serializePublic(null));
    useGameStore.setState({ playerId: 'a', roomId: 'room', isConnected: true, isReconnecting: false });
    applyServerState(snapshot());
    const store = useGameStore.getState();
    store.startPreview(1, 0);
    const preview = useGameStore.getState().previewTile;
    expect(preview).not.toBeNull();

    applyServerState(snapshot(), undefined, true);
    expect(useGameStore.getState().previewTile).toBe(preview);
    store.confirmPreview();
    store.selectUnitAction({ type: 'placeUnit', unitType: 'meeple', featureId: 'road_s' }, { x: 50, y: 50 });
    applyServerState(snapshot(), undefined, true);
    expect(useGameStore.getState()).toMatchObject({ phase: 'unitAction', drawnTile: null });
    expect(getPlacedUnits(useGameStore.getState().board.get('1,0'))[0]).toMatchObject({ isTemporary: true, featureId: 'road_s' });

    // Полный снимок сбрасывает выбор, обычная рассылка того же хода его сохраняет.
    applyServerState(snapshot());
    expect(useGameStore.getState()).toMatchObject({ phase: 'placeTile', moveSnapshot: null, unitActionDraft: null });
    expect(useGameStore.getState().board.size).toBe(1);

    store.startPreview(1, 0);
    const changed = snapshot();
    const tile = changed.board['0,0'];
    changed.board = { ...changed.board, '1,0': { ...tile, x: 1 } };
    applyServerState(changed, undefined, true);
    expect(useGameStore.getState()).toMatchObject({ previewTile: null, previewRegionManager: null, moveSnapshot: null });
    expect(useGameStore.getState().board.size).toBe(2);
  });

  it('публикует сетевые очки одновременно с появлением визуального мипла', () => {
    vi.useFakeTimers();
    const server = new ServerGameState();
    server.initialize(profiles, config, 'road-presentation');
    server.deck = server.deck.filter(tile => tile.id === 'tile_FFRF-M');
    server.drawTile();
    server.commitMove('a', { x: 1, y: 0, rotation: 90 }, { type: 'placeUnit', unitType: 'meeple', featureId: 'road_s' });
    server.nextTurn();
    server.drawTile();
    useGameStore.setState({ roomId: 'room', playerId: 'a' });
    const snapshot = () => server.serializeForPlayer('a', server.serializePublic(null));
    applyServerState(snapshot());
    const result = server.commitMove('b', { x: -1, y: 0, rotation: 270 }, { type: 'skip' });
    if (!result.ok) throw new Error(result.error);

    const states: ReturnType<typeof useGameStore.getState>[] = [];
    const stop = useGameStore.subscribe(state => states.push(state));
    applyServerState(snapshot(), { kind: 'move', playerId: 'b', placedTile: result.placedTile, regions: result.regions });
    stop();
    expect(states[0]).toMatchObject({ pendingScore: { a: 3 }, ghostMeeples: [{ playerId: 'a' }] });
    expect(getPlacedUnits(states[0].board.get('1,0'))[0]).toBeUndefined();
    expect(states[0].players[0]).toMatchObject({ score: 3, inventory: { meeple: { available: 7 } } });
  });

  it('замыкает стартовую дорогу, возвращает мипла и доигрывает локальную партию', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('localStorage', { setItem: vi.fn(), removeItem: vi.fn() });
    const store = useGameStore.getState();
    store.initGame(profiles, config);

    // Для воспроизводимого финала оставляем два подлинных экземпляра из колоды:
    // они закрывают восточный и западный конец дороги стартового тайла.
    const deck = useGameStore.getState().deck.filter(tile => tile.id === 'tile_FFRF-M');
    expect(deck).toHaveLength(2);
    useGameStore.setState({ deck, deckCount: deck.length });
    store.drawTile();
    store.startPreview(1, 0);
    expect(useGameStore.getState().previewTile?.rotation).toBe(90);
    store.confirmPreview();
    store.selectUnitAction({ type: 'placeUnit', unitType: 'meeple', featureId: 'road_s' }, { x: 50, y: 50 });
    store.confirmUnitAction();
    expect(getUnitCount(useGameStore.getState().players[0].inventory, 'meeple')).toBe(6);
    expect(getPlacedUnits(useGameStore.getState().board.get('1,0'))[0]).toMatchObject({ playerId: 'a', featureId: 'road_s' });

    store.drawTile();
    store.startPreview(-1, 0);
    expect(useGameStore.getState().previewTile?.rotation).toBe(270);
    store.confirmPreview();
    const states: ReturnType<typeof useGameStore.getState>[] = [];
    const stop = useGameStore.subscribe(state => states.push(state));
    store.confirmUnitAction();
    stop();
    expect(states[0]).toMatchObject({ pendingScore: { a: 3 }, ghostMeeples: [{ playerId: 'a' }] });
    expect(getPlacedUnits(states[0].board.get('1,0'))[0]).toBeUndefined();
    await vi.runAllTimersAsync();
    expect(useGameStore.getState().players[0]).toMatchObject({ score: 3, inventory: { meeple: { available: 7 } } });
    expect(getPlacedUnits(useGameStore.getState().board.get('1,0'))[0]).toBeUndefined();

    store.drawTile();
    await vi.runAllTimersAsync();
    expect(useGameStore.getState().phase).toBe('gameOver');
    expect(useGameStore.getState().players[0].pointsByCategory.road).toBe(3);
  });

  it('после выхода во время финального показа старая партия не открывает итоги поверх новой', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('localStorage', { setItem: vi.fn(), removeItem: vi.fn() });
    const store = useGameStore.getState();
    store.initGame(profiles, config);
    const cap = useGameStore.getState().deck.find(tile => tile.id === 'tile_FFRF-M')!;
    useGameStore.setState({ deck: [cap], deckCount: 1 });
    store.drawTile();
    store.startPreview(1, 0);
    store.confirmPreview();
    store.selectUnitAction({ type: 'placeUnit', unitType: 'meeple', featureId: 'road_s' }, { x: 50, y: 50 });
    store.confirmUnitAction();
    expect(useGameStore.getState()).toMatchObject({ phase: 'endTurn', ghostMeeples: [{ playerId: 'a' }] });
    store.exitToLobby();
    store.initGame(profiles, config);
    store.drawTile();
    await vi.runAllTimersAsync();
    expect(useGameStore.getState()).toMatchObject({
      phase: 'placeTile', ghostMeeples: [], completionAnimations: [], gameEndTime: null,
      players: [{ score: 0, inventory: { meeple: { available: 7 } } }, { score: 0, inventory: { meeple: { available: 7 } } }],
    });
  });

  it('сохраняет локальный экземпляр и часы при отмене превью, автозагрузке и ручной загрузке', () => {
    const files = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => files.get(key) ?? null,
      setItem: (key: string, value: string) => files.set(key, value),
      removeItem: (key: string) => files.delete(key),
    });
    const store = useGameStore.getState();
    store.initGame(profiles, config);
    useGameStore.setState({
      gameTimeControl: { baseSeconds: 300, incrementSeconds: 3 },
      clockSnapshot: { banksMs: { a: 290000, b: 300000 }, receivedAt: Date.now(), activePlayerId: null },
    });
    store.drawTile();
    const { drawnTile, board, deck } = useGameStore.getState();
    expect(drawnTile).not.toBeNull();
    if (!drawnTile) throw new Error('Ожидался тайл в руке');
    const [x, y] = [...getValidPlacementCells(drawnTile, board)][0].split(',').map(Number);
    store.startPreview(x, y);
    expect(useGameStore.getState().previewTile?.tile).toBe(drawnTile);
    store.cancelPreview();
    expect(useGameStore.getState().previewTile).toBeNull();
    store.startPreview(x, y);
    store.confirmPreview();
    expect(useGameStore.getState().phase).toBe('unitAction');
    store.saveDebugGame();
    expect(Object.keys(JSON.parse(files.get(SAVE_KEYS.DEBUG)!).board)).toEqual([...board.keys()]);

    const profile = { playerName: 'Новый профиль', playerColor: profiles[1].color };
    store.setPlayerName(profile.playerName);
    store.setPlayerColor(profile.playerColor);
    for (const load of [store.loadLocalGame, store.loadDebugGame]) {
      useGameStore.setState({ content: null, board: new Map(), players: [], drawnTile: null, deck: [], clockSnapshot: null });
      load();
      expect(useGameStore.getState()).toMatchObject({
        ...profile, phase: 'placeTile', drawnTile, deck, players: profiles,
      });
      expect(files.get('Fiefdom_player_name')).toBe(profile.playerName);
      expect(files.get('Fiefdom_player_color')).toBe(profile.playerColor);
      expect(useGameStore.getState().clockSnapshot?.banksMs).toEqual({ a: 290000, b: 300000 });
      expect(useGameStore.getState().content?.expansions).toEqual([{ id: 'base', version: '3.0.0' }]);
    }

    const saved = JSON.parse(files.get(SAVE_KEYS.LOCAL)!);
    expect(saved.saveVersion).toBe(4);
    expect(saved.players[0]).toMatchObject({ inventory: { meeple: 7 } });
    expect(saved.players[0]).not.toHaveProperty('meepleCount');
    expect(deserializeGameState(saved).board.get('0,0')?.geometrySeed).toBe(board.get('0,0')?.geometrySeed);
    const invalid = JSON.stringify({ ...saved, expansions: [{ id: 'base', version: 'wrong' }] });
    files.set(SAVE_KEYS.LOCAL, invalid);
    expect(store.loadLocalGame()).toBe(false);
    expect(files.get(SAVE_KEYS.LOCAL)).toBe(invalid);
    expect(() => deserializeGameState({ ...saved, expansions: undefined })).toThrow(/Некорректный список/);

    for (const saveVersion of [1, 2, 3, undefined]) {
      const old = JSON.stringify({ ...saved, saveVersion });
      files.set(SAVE_KEYS.LOCAL, old);
      expect(getSaveMeta(SAVE_KEYS.LOCAL)).toBeNull();
      expect(store.loadLocalGame()).toBe(false);
      expect(files.get(SAVE_KEYS.LOCAL)).toBe(old);
    }
  });
});
