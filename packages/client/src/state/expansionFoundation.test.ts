/** Регрессии состава партии, предварительного размещения, снимков и финального подсчёта. */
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
import { CreateRoomSchema } from '@fiefdom/shared/protocol/schemas';
import { ServerGameState } from '../../../server/src/state/ServerGameState';
import { applyServerState } from '@/network/stateSync/applyServerState';
import { getBundle } from '@/assets/tileGeometry';
import { deserializeGameState, SAVE_KEYS } from './gameSaveManager';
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
  it('загружает 72 физических тайла, стартовый тайл и восемь миплов из базового набора', () => {
    const content = resolveGameContent(config);
    expect(content.expansions).toEqual([{ id: 'base', version: '2.1.0' }]);
    expect(content.tiles.reduce((sum, tile) => sum + tile.quantity, 0)).toBe(72);
    expect(content.startTileId).toBe('tile_CRFR');
    expect(content.tiles.some(tile => tile.id === content.startTileId)).toBe(true);
    expect(content.pieces.meeple).toBe(8);
  });

  it('использует порядок регистрации, поддерживает набор без тайлов и изолирует партии', () => {
    const forest = fixture('forest');
    const meadow = fixture('meadow');
    const figures = { ...fixture('figures'), tiles: [], pieces: { scout: 1 } };
    const registry = createContentRegistry([base, forest, meadow, figures]);
    const first = resolveGameContent({ expansions: ['meadow', 'figures', 'forest'] }, registry);
    const second = resolveGameContent({ expansions: ['figures', 'forest', 'meadow'] }, registry);
    const third = resolveGameContent({ expansions: ['meadow'] }, registry);
    expect(first).toEqual(second);
    expect(first.tiles).not.toBe(second.tiles);
    expect(first.tiles.slice(-2).map(tile => tile.id)).toEqual(['tile_forest', 'tile_meadow']);
    expect(first.pieces).toEqual({ meeple: 8, scout: 1 });
    expect(third.expansions.map(set => set.id)).toEqual(['base', 'meadow']);
    expect(third.pieces).toEqual({ meeple: 8 });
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
    const registry = createContentRegistry([base, { ...extra, pieces: { meeple: 1 } }, start]);
    expect(() => resolveGameContent({ expansions: ['missing'] }, registry)).toThrow(/Неизвестный набор.*missing/);
    expect(() => resolveGameContent({ expansions: ['extra', 'extra'] }, registry)).toThrow(/уже включён/);
    expect(() => resolveGameContent({ expansions: ['base'] }, registry)).toThrow(/уже включён/);
    expect(() => resolveGameContent({ expansions: ['extra'] }, registry)).toThrow(/фигурок «meeple»/);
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
  // Подписи пар [ID, зерно] записаны на dev до замены createDeck.
  it.each([
    ['party-a', '31713fc681aefcb9b9d83f8d7ecabd68c39c05ce6c741cbef525c67ade85799a', '378508c6ca930c59e79aaf336d017de22922f5a7b4515ea24533e46e25030154'],
    ['party-b', '944cd8896080b324da4a4398f03598d0b5030644b678117e2f5a88e706b0fca3', '3f359a9aaf51e16fc5c0ef152da2a9599fa92d03f51cf3b82d08fba45d9c4eaf'],
    ['party-save', '08146f18966eff7f6e249393c81a04461ffd3fd03b3eb0928a76d4acae3f845f', '7bbc469647f428a4d51989ac39f67ba31ace5973af02886cbad8d4e4d167d324'],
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
      ...profile, score: 0, meepleCount: 8, pointsByCategory: { road: 0, city: 0, field: 0, monastery: 0 },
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
  it('передаёт состав и приватный тайл только его владельцу, отвергает несовместимый снимок', () => {
    const server = new ServerGameState();
    server.initialize(profiles, config, 'private-test-seed');
    expect(server.drawTile()).toBe(true);
    const common = server.serializePublic(null);
    const spectator = server.serializeForPlayer('b', common);
    const own = server.serializeForPlayer('a', common);
    expect(spectator.drawnTile).toBeNull();
    expect(own.drawnTile).toEqual(server.drawnTile);
    expect(own.expansions).toEqual([{ id: 'base', version: '2.1.0' }]);
    expect(own).not.toHaveProperty('deck');
    expect(JSON.stringify(own)).not.toContain('private-test-seed');
    expect(applyServerState(own)).toBe(true);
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
    useGameStore.setState({ playerId: 'a', roomId: 'room' });
    applyServerState(snapshot());
    const store = useGameStore.getState();
    store.startPreview(1, 0);
    const preview = useGameStore.getState().previewTile;
    expect(preview).not.toBeNull();

    applyServerState(snapshot());
    expect(useGameStore.getState().previewTile).toBe(preview);
    store.confirmPreview();
    store.selectMeepleSpot('road_s', 50, 50);
    applyServerState(snapshot());
    expect(useGameStore.getState()).toMatchObject({ phase: 'placeMeeple', drawnTile: null });
    expect(useGameStore.getState().board.get('1,0')?.meeple).toMatchObject({ isTemporary: true, featureId: 'road_s' });

    // Неопределённый результат уже отправленного хода требует повторной примерки.
    useGameStore.setState({ phase: 'endTurn' });
    applyServerState(snapshot());
    expect(useGameStore.getState()).toMatchObject({ phase: 'placeTile', moveSnapshot: null });
    expect(useGameStore.getState().board.size).toBe(1);

    store.startPreview(1, 0);
    const changed = snapshot();
    const tile = changed.board['0,0'];
    changed.board = { ...changed.board, '1,0': { ...tile, x: 1 } };
    applyServerState(changed);
    expect(useGameStore.getState()).toMatchObject({ previewTile: null, previewRegionManager: null, moveSnapshot: null });
    expect(useGameStore.getState().board.size).toBe(2);
  });

  it('публикует сетевые очки одновременно с появлением визуального мипла', () => {
    vi.useFakeTimers();
    const server = new ServerGameState();
    server.initialize(profiles, config, 'road-presentation');
    server.deck = server.deck.filter(tile => tile.id === 'tile_FFRF-M');
    server.drawTile();
    server.commitMove('a', { x: 1, y: 0, rotation: 90 }, 'road_s');
    server.nextTurn();
    server.drawTile();
    useGameStore.setState({ roomId: 'room', playerId: 'a' });
    const snapshot = () => server.serializeForPlayer('a', server.serializePublic(null));
    applyServerState(snapshot());
    const result = server.commitMove('b', { x: -1, y: 0, rotation: 270 }, null);
    if (!result.ok) throw new Error(result.error);

    const states: ReturnType<typeof useGameStore.getState>[] = [];
    const stop = useGameStore.subscribe(state => states.push(state));
    applyServerState(snapshot(), { kind: 'move', playerId: 'b', placedTile: result.placedTile, regions: result.regions });
    stop();
    expect(states[0]).toMatchObject({ pendingScore: { a: 3 }, ghostMeeples: [{ playerId: 'a' }] });
    expect(states[0].board.get('1,0')?.meeple).toBeUndefined();
    expect(states[0].players[0]).toMatchObject({ score: 3, meepleCount: 8 });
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
    store.selectMeepleSpot('road_s', 50, 50);
    store.confirmMeeple();
    expect(useGameStore.getState().players[0].meepleCount).toBe(7);
    expect(useGameStore.getState().board.get('1,0')?.meeple).toMatchObject({ playerId: 'a', featureId: 'road_s' });

    store.drawTile();
    store.startPreview(-1, 0);
    expect(useGameStore.getState().previewTile?.rotation).toBe(270);
    store.confirmPreview();
    const states: ReturnType<typeof useGameStore.getState>[] = [];
    const stop = useGameStore.subscribe(state => states.push(state));
    store.confirmMeeple();
    stop();
    expect(states[0]).toMatchObject({ pendingScore: { a: 3 }, ghostMeeples: [{ playerId: 'a' }] });
    expect(states[0].board.get('1,0')?.meeple).toBeUndefined();
    await vi.runAllTimersAsync();
    expect(useGameStore.getState().players[0]).toMatchObject({ score: 3, meepleCount: 8 });
    expect(useGameStore.getState().board.get('1,0')?.meeple).toBeUndefined();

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
    store.selectMeepleSpot('road_s', 50, 50);
    store.confirmMeeple();
    expect(useGameStore.getState()).toMatchObject({ phase: 'endTurn', ghostMeeples: [{ playerId: 'a' }] });
    store.exitToLobby();
    store.initGame(profiles, config);
    store.drawTile();
    await vi.runAllTimersAsync();
    expect(useGameStore.getState()).toMatchObject({
      phase: 'placeTile', ghostMeeples: [], completionAnimations: [], gameEndTime: null,
      players: [{ score: 0, meepleCount: 8 }, { score: 0, meepleCount: 8 }],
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
    store.saveDebugGame();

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
      expect(useGameStore.getState().content?.expansions).toEqual([{ id: 'base', version: '2.1.0' }]);
    }

    const saved = JSON.parse(files.get(SAVE_KEYS.LOCAL)!);
    expect(deserializeGameState(saved).board.get('0,0')?.geometrySeed).toBe(board.get('0,0')?.geometrySeed);
    const invalid = JSON.stringify({ ...saved, expansions: [{ id: 'base', version: 'wrong' }] });
    files.set(SAVE_KEYS.LOCAL, invalid);
    expect(store.loadLocalGame()).toBe(false);
    expect(files.get(SAVE_KEYS.LOCAL)).toBe(invalid);
    expect(() => deserializeGameState({ ...saved, expansions: undefined })).toThrow(/Некорректный список/);

    delete saved.saveVersion;
    delete saved.expansions;
    delete saved.board['0,0'].geometrySeed;
    const historicalTile = { id: drawnTile.id, features: drawnTile.features, quantity: 1 };
    const legacy = { ...saved, drawnTile: historicalTile, deck: [historicalTile] };
    const migrated = deserializeGameState(legacy);
    expect(migrated.content.expansions).toEqual([{ id: 'base', version: '2.1.0' }]);
    expect(migrated.drawnTile?.geometrySeed).toBe(drawnTile.id);
    const historicalStart = migrated.board.get('0,0')!;
    expect(historicalStart.geometrySeed).toBe(historicalStart.templateId);
    expect(getBundle(historicalStart.templateId, historicalStart.geometrySeed)?.geometrySeed).toBe(historicalStart.templateId);
    expect(migrated.deck[0]).not.toHaveProperty('quantity');
    expect(deserializeGameState(legacy).deck).toEqual(migrated.deck);
  });
});
