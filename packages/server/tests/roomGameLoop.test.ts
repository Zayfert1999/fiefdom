/** Интеграционные проверки игрового цикла, версии снимков и часов с управляемым временем. */
import { getUnitCount } from '@fiefdom/shared/game/unitInventory';
import { getPlacedUnits } from '@fiefdom/shared/game/placedUnits';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyMove } from '@fiefdom/shared/game/applyMove';
import { resolutionDurationMs } from '@fiefdom/shared/game/animationTiming';
import { finalizeRegions } from '@fiefdom/shared/game/applyRegions';
import { resolveGameContent } from '@fiefdom/shared/content/resolveGameContent';
import type { MoveCommand, RoomSettings, ServerToClientEvents } from '@fiefdom/shared/protocol/events';
import { MoveCommandSchema } from '@fiefdom/shared/protocol/schemas';
import { PlayerConnection } from '../src/state/PlayerConnection';
import { ServerGameState } from '../src/state/ServerGameState';
import { RoomBroadcaster } from '../src/rooms/RoomBroadcaster';
import { RoomGameLoop } from '../src/rooms/RoomGameLoop';
import { logger } from '../src/utils/logger';

type StateMessage = Parameters<ServerToClientEvents['game:state-update']>[0];
const timeControl = { baseSeconds: 300, incrementSeconds: 3 };
const settings: RoomSettings = {
  maxPlayers: 2, isPrivate: false, showDeadCells: true, enabledDeckView: true,
  timeControl, gameConfig: { expansions: [] },
};

let loop: RoomGameLoop;
let state: ServerGameState;
let broadcaster: RoomBroadcaster;
let first: PlayerConnection;
let second: PlayerConnection;
let messages: Map<string, ReturnType<typeof vi.spyOn<PlayerConnection, 'emit'>>>;
let roomSettings: RoomSettings;

function updates(playerId: string): StateMessage[] {
  return (messages.get(playerId)?.mock.calls ?? [])
    .filter(([event]) => event === 'game:state-update').map(([, update]) => update as StateMessage);
}

function latest(playerId: string): StateMessage {
  const calls = messages.get(playerId)?.mock.calls ?? [];
  const update = calls.findLast(([event]) => event === 'game:state-update');
  if (!update) throw new Error('Ожидался полный снимок');
  return update[1] as StateMessage;
}

function prepare(extraTile = true) {
  loop.initializeGame();
  const caps = state.deck.filter(tile => tile.id === 'tile_FFRF-M');
  state.deck = extraTile ? [state.deck.find(tile => tile.id === 'tile_CFFF')!, ...caps] : caps;
  loop.startFirstTurn();
}

const command = (x: 1 | -1, withMeeple: boolean): MoveCommand => ({
  gameId: state.gameId, turnId: state.turnId, commandId: randomUUID(),
  tile: { x, y: 0, rotation: x === 1 ? 90 : 270 },
  action: withMeeple ? { type: 'placeUnit', unitType: 'meeple', featureId: 'road_s' } : { type: 'skip' },
});

function prepareAbbots(lastMove: boolean): MoveCommand {
  roomSettings.gameConfig = { expansions: ['abbots'] };
  loop.initializeGame();
  const gardenTile = state.deck.find(tile => tile.id === 'tile_CFFF-G')!;
  const monasteries = state.deck.filter(tile => tile.id === 'tile_FFFF-M');
  state.deck = [...monasteries.slice(0, lastMove ? 2 : 3), gardenTile];
  loop.startFirstTurn();
  expect(latest('a').gameState).toMatchObject({
    expansions: [{ id: 'base' }, { id: 'abbots', version: '1.0.0' }],
    drawnTile: { id: gardenTile.id, gardenCenter: gardenTile.gardenCenter },
    players: [{ inventory: { meeple: 7, abbot: 1 } }, { inventory: { meeple: 7, abbot: 1 } }],
  });
  expect(latest('b').gameState.drawnTile).toBeNull();
  expect(loop.handleCommitMove('a', MoveCommandSchema.parse({
    ...command(1, false), tile: { x: 0, y: 1, rotation: 90 },
    action: { type: 'placeUnit', unitType: 'abbot', featureId: 'garden' },
  }), Date.now()).ok).toBe(true);
  const [unit] = getPlacedUnits(latest('b').gameState.board['0,1']);
  expect(unit.unitType).toBe('abbot');
  vi.advanceTimersByTime(resolutionDurationMs({ unitPlaced: true, regions: [] }));
  const next = {
    ...command(1, false), tile: { x: 0, y: 2, rotation: 0 },
    action: { type: 'recallUnit', tileKey: '0,1', unitId: unit.id },
  } as const;
  expect(loop.handleCommitMove('b', next, Date.now())).toMatchObject({ ok: false, code: 'INVALID_ACTION' });
  expect(loop.handleCommitMove('b', {
    ...next, action: { type: 'placeUnit', unitType: 'abbot', featureId: 'monastery' },
  }, Date.now()).ok).toBe(true);
  vi.advanceTimersByTime(resolutionDurationMs({ unitPlaced: true, regions: [] }));
  return MoveCommandSchema.parse({
    ...command(-1, false), tile: { x: -1, y: 1, rotation: 0 }, action: next.action,
  });
}

describe('серверная обработка хода', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 10_000 });
    vi.spyOn(logger, 'info').mockImplementation(() => {});
    vi.spyOn(logger, 'warn').mockImplementation(() => {});
    state = new ServerGameState();
    first = new PlayerConnection({ id: 'a', name: 'Аня', color: '#334455' }, null);
    second = new PlayerConnection({ id: 'b', name: 'Борис', color: '#554433' }, null);
    const players = new Map([[first.id, first], [second.id, second]]);
    messages = new Map([...players].map(([id, conn]) => [id, vi.spyOn(conn, 'emit')]));
    broadcaster = new RoomBroadcaster(players, state, 'TEST01', () => loop.getClockSnapshot());
    roomSettings = { ...settings };
    loop = new RoomGameLoop(players, state, broadcaster, roomSettings);
  });

  afterEach(() => {
    loop.dispose();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('публикует только приватную руку получателя и совпадает с Shared', () => {
    prepare();
    expect(latest('a').gameState.drawnTile?.id).toBe('tile_FFRF-M');
    expect(latest('b').gameState.drawnTile).toBeNull();
    expect(latest('b').gameState.clock?.activePlayerId).toBe('a');
    expect(latest('b').gameState).not.toHaveProperty('deck');

    const move = command(1, true);
    const direct = applyMove(state, 'a', move.tile, move.action);
    if (!direct.ok) throw new Error(direct.error);
    expect(loop.handleCommitMove('a', move, Date.now()).ok).toBe(true);
    expect(state.board).toEqual(direct.board);
    expect(state.players).toEqual(direct.players);
    expect(state.regionManager.serialize()).toEqual(direct.regionManager.serialize());
    expect(latest('b').presentation?.kind).toBe('move');
  });

  it('отклоняет чужие, устаревшие и недопустимые команды, оставляя часы активными', () => {
    prepare();
    const move = command(1, false);
    const now = Date.now();
    const before = state.serializePublic(loop.getClockSnapshot());
    expect(loop.handleCommitMove('b', move, now)).toMatchObject({ ok: false, code: 'NOT_YOUR_TURN' });
    expect(loop.handleCommitMove('a', { ...move, turnId: move.turnId - 1 }, now)).toMatchObject({ ok: false, code: 'STALE_TURN' });
    expect(loop.handleCommitMove('a', { ...move, gameId: randomUUID() }, now)).toMatchObject({ ok: false, code: 'STALE_TURN' });
    expect(loop.handleCommitMove('a', { ...move, tile: { ...move.tile, x: 0 } }, now)).toMatchObject({ ok: false, code: 'CELL_OCCUPIED' });
    expect(state.serializePublic(loop.getClockSnapshot())).toEqual(before);
    vi.advanceTimersByTime(750);
    expect(loop.getClockSnapshot()).toMatchObject({ activePlayerId: 'a', banksMs: { a: 299250 } });
  });

  it('сохраняет ход при бездействии и обрыве связи, приостанавливает только пустую игру', () => {
    prepare();
    const tile = state.drawnTile;
    const turnId = state.turnId;

    vi.advanceTimersByTime(70_000);
    first.markDisconnected();
    loop.onConnectionChanged();
    vi.advanceTimersByTime(25_000);
    expect(state.drawnTile).toEqual(tile);
    expect(state.turnId).toBe(turnId);
    expect(loop.getClockSnapshot()).toMatchObject({ activePlayerId: 'a', banksMs: { a: 205_000 } });

    second.markDisconnected();
    loop.onConnectionChanged();
    vi.advanceTimersByTime(120_000);
    expect(loop.getClockSnapshot()).toMatchObject({ activePlayerId: null, banksMs: { a: 205_000 } });

    second.isDisconnected = false;
    loop.onConnectionChanged();
    vi.advanceTimersByTime(205_000);
    expect(state.timedOutIds).toEqual(['a']);
    expect(state.phase).toBe('gameOver');
    expect(loop.getClockSnapshot()?.banksMs.a).toBe(0);
  });

  it('отклоняет ход в момент истечения банка до тика', () => {
    prepare();
    const move = command(1, true);
    vi.setSystemTime(Date.now() + 300_000);
    expect(loop.handleCommitMove('a', move, Date.now())).toMatchObject({ ok: false, code: 'TURN_EXPIRED' });
    expect(state.board.size).toBe(1);
    expect(loop.getClockSnapshot()?.banksMs.a).toBe(0);
    expect(state.timedOutIds).toEqual(['a']);
  });

  it('немедленно оценивает регион, замораживает часы и повторно выдаёт ту же квитанцию', () => {
    prepare();
    vi.advanceTimersByTime(250);
    const move = command(1, true);
    const ack = loop.handleCommitMove('a', move, Date.now());
    expect(ack.ok).toBe(true);
    expect(loop.getClockSnapshot()).toMatchObject({ activePlayerId: null, banksMs: { a: 302750, b: 300000 } });
    vi.advanceTimersByTime(resolutionDurationMs({ unitPlaced: true, regions: [] }));
    expect(loop.getClockSnapshot()?.activePlayerId).toBe('b');
    expect(loop.handleCommitMove('a', move, Date.now())).toEqual(ack);

    const close = command(-1, false);
    const closeAck = loop.handleCommitMove('b', close, Date.now());
    expect(closeAck.ok).toBe(true);
    expect(latest('a')).toMatchObject({
      gameState: { players: [{ score: 3, inventory: { meeple: 7 } }, { score: 0, inventory: { meeple: 7 } }], turnOpen: false },
      presentation: { kind: 'move', regions: [{ points: 3 }] },
    });
    expect(getPlacedUnits(latest('b').gameState.board['1,0'])).toEqual([]);
    vi.advanceTimersByTime(500);
    second.isDisconnected = true;
    loop.onConnectionChanged();
    second.isDisconnected = false;
    loop.onConnectionChanged();
    const restored = state.serializeForPlayer('b', state.serializePublic(loop.getClockSnapshot()));
    expect(restored).toMatchObject({ turnOpen: false, clock: { activePlayerId: null, banksMs: { a: 302750, b: 303000 } } });
    expect(loop.handleCommitMove('b', close, Date.now())).toEqual(closeAck);
    expect(state.players[0].score).toBe(3);
    vi.advanceTimersByTime(resolutionDurationMs({ unitPlaced: false, regions: [{ reason: 'completion' }] }) - 500);
    expect(loop.getClockSnapshot()?.activePlayerId).toBe('a');
  });

  it('выдаёт прежний ACK после дедлайна только для идентичной команды', () => {
    prepare();
    const move = command(1, true);
    vi.setSystemTime(Date.now() + 299_999);
    const ack = loop.handleCommitMove('a', move, Date.now());
    expect(ack.ok).toBe(true);
    expect(loop.getClockSnapshot()).toMatchObject({ activePlayerId: null, banksMs: { a: 3001 } });

    vi.advanceTimersByTime(5);
    const before = state.serializePublic(loop.getClockSnapshot());
    const published = messages.get('a')?.mock.calls.length;
    expect(loop.handleCommitMove('a', { ...move, tile: { ...move.tile }, action: { featureId: 'road_s', unitType: 'meeple', type: 'placeUnit' } }, Date.now())).toEqual(ack);
    const changedCommands: MoveCommand[] = [
      { ...move, tile: { ...move.tile, x: -1 } },
      { ...move, tile: { ...move.tile, rotation: 270 as const } },
      { ...move, action: { type: 'skip' } },
      { ...move, action: { type: 'placeUnit', unitType: 'scout', featureId: 'road_s' } },
      { ...move, action: { type: 'placeUnit', unitType: 'meeple', featureId: 'monastery' } },
      { ...move, turnId: move.turnId + 1 },
    ];
    for (const changed of changedCommands) expect(loop.handleCommitMove('a', changed, Date.now())).toMatchObject({ ok: false, code: 'COMMAND_CONFLICT' });
    expect(state.serializePublic(loop.getClockSnapshot())).toEqual(before);
    expect(messages.get('a')?.mock.calls.length).toBe(published);
  });

  it('проверяет схему действий и отклоняет смешанные или прежние команды', () => {
    prepare();
    const move = command(1, true);
    const { action, ...legacy } = move;
    expect(MoveCommandSchema.safeParse(move).success).toBe(true);
    expect(MoveCommandSchema.safeParse({ ...legacy, meeple: { featureId: 'road_s' } }).success).toBe(false);
    expect(MoveCommandSchema.safeParse({ ...move, action: { ...action, tileKey: '0,0', unitId: 'a' } }).success).toBe(false);
    expect(MoveCommandSchema.safeParse({ ...move, action: { type: 'recallUnit', tileKey: '00,0', unitId: 'a' } }).success).toBe(false);
    const before = state.serializePublic(loop.getClockSnapshot());
    const forged = { ...move, action: { type: 'recallUnit', tileKey: '0,0', unitId: 'a' } } as const;
    expect(loop.handleCommitMove('a', MoveCommandSchema.parse(forged), Date.now())).toMatchObject({ ok: false, code: 'INVALID_ACTION' });
    const disabled = { ...move, action: { type: 'placeUnit', unitType: 'abbot', featureId: 'monastery' } } as const;
    expect(loop.handleCommitMove('a', MoveCommandSchema.parse(disabled), Date.now())).toMatchObject({ ok: false, code: 'INVALID_ACTION' });
    expect(state.serializePublic(loop.getClockSnapshot())).toEqual(before);
  });

  it('запоминает точную цель отзыва и возвращает фигурку и инкремент один раз', () => {
    const recall = prepareAbbots(false);
    const expected = applyMove(state, 'a', recall.tile, recall.action);
    if (!expected.ok) throw new Error(expected.error);
    const [unit] = getPlacedUnits(latest('b').gameState.board['0,1']);
    vi.advanceTimersByTime(250);
    const ack = loop.handleCommitMove('a', recall, Date.now());
    expect(ack.ok).toBe(true);
    const applied = latest('b');
    expect(applied.presentation?.kind).toBe('move');
    expect(applied.presentation?.regions[0]).toMatchObject({
      category: 'garden', reason: 'recall', points: 4, meeples: [{ unitType: 'abbot', unitId: unit.id }],
    });
    expect(applied.gameState.players[0].inventory.abbot).toBe(1);
    expect(state.board).toEqual(expected.board);
    expect(state.players).toEqual(expected.players);
    expect(state.regionManager.serialize()).toEqual(expected.regionManager.serialize());
    const accepted = state.serializePublic(loop.getClockSnapshot());
    expect(accepted.clock?.banksMs.a).toBe(305750);
    first.isDisconnected = true;
    loop.onConnectionChanged();
    vi.advanceTimersByTime(500);
    first.isDisconnected = false;
    loop.onConnectionChanged();
    const restored = state.serializeForPlayer('a', state.serializePublic(loop.getClockSnapshot()));
    expect(restored).toMatchObject({
      revision: applied.gameState.revision, turnOpen: false, drawnTile: null,
      players: [{ score: 4, pointsByCategory: { garden: 4 }, inventory: { abbot: 1 } }, { score: 0, inventory: { abbot: 0 } }],
    });
    expect(loop.handleCommitMove('a', recall, Date.now())).toEqual(ack);
    for (const action of [
      { type: 'recallUnit', tileKey: '0,0', unitId: unit.id },
      { type: 'recallUnit', tileKey: '0,1', unitId: 'stale' },
    ] as const) {
      expect(loop.handleCommitMove('a', { ...recall, action }, Date.now())).toMatchObject({ ok: false, code: 'COMMAND_CONFLICT' });
    }
    expect(state.serializePublic(loop.getClockSnapshot())).toEqual(accepted);
    const remaining = resolutionDurationMs({ unitPlaced: false, regions: expected.regions }) - 500;
    vi.advanceTimersByTime(remaining - 1);
    expect(latest('b').gameState).toMatchObject({ turnOpen: false, revision: applied.gameState.revision });
    expect(loop.getClockSnapshot()?.activePlayerId).toBeNull();
    vi.advanceTimersByTime(1);
    expect(latest('b').gameState.turnOpen).toBe(true);
    expect(loop.getClockSnapshot()).toMatchObject({ activePlayerId: 'b', banksMs: { a: 305750 } });
  });

  it('публикует отзыв последним ходом и итог другого аббата в следующей ревизии', () => {
    const recall = prepareAbbots(true);
    const move = applyMove(state, 'a', recall.tile, recall.action);
    if (!move.ok) throw new Error(move.error);
    const expected = finalizeRegions(move.board, move.regionManager, move.players, resolveGameContent(roomSettings.gameConfig).scoreCategories);
    const ack = loop.handleCommitMove('a', recall, Date.now());
    if (!ack.ok) throw new Error(ack.code);
    const [played, final] = updates('b').slice(-2);
    expect(played.gameState.revision).toBe(ack.revision);
    expect(played.presentation?.regions[0]).toMatchObject({ reason: 'recall', category: 'garden', points: 4 });
    expect(final.gameState.revision).toBe(ack.revision + 1);
    expect(final.presentation).toMatchObject({ kind: 'final', regions: [{ reason: 'final', category: 'monastery', points: 3 }] });
    expect(state.players).toEqual(expected.players);
    expect(state.board).toEqual(expected.board);
    expect(loop.handleCommitMove('a', recall, Date.now())).toEqual(ack);
    expect(state.finalizeGame()).toEqual([]);
  });

  it('при исчерпании банка отвергает отзыв и не размещает последний тайл', () => {
    const recall = prepareAbbots(true);
    const boardSize = state.board.size;
    vi.setSystemTime(Date.now() + loop.getClockSnapshot()!.banksMs.a);
    expect(loop.handleCommitMove('a', recall, Date.now())).toMatchObject({ ok: false, code: 'TURN_EXPIRED' });
    expect(state.board.size).toBe(boardSize);
    expect(state.timedOutIds).toContain('a');
    expect(updates('b').flatMap(update => update.presentation?.regions ?? []).every(region => region.reason !== 'recall')).toBe(true);
  });

  it('не запускает часы нового хода, пока вся комната отключена', () => {
    prepare();
    expect(loop.handleCommitMove('a', command(1, false), Date.now()).ok).toBe(true);
    first.isDisconnected = true;
    second.isDisconnected = true;
    loop.onConnectionChanged();

    vi.advanceTimersByTime(resolutionDurationMs({ unitPlaced: false, regions: [] }) + 1500);
    expect(state.currentPlayer.id).toBe('b');
    expect(loop.getClockSnapshot()).toMatchObject({ activePlayerId: null, banksMs: { b: 300000 } });
    second.isDisconnected = false;
    loop.onConnectionChanged();
    expect(loop.getClockSnapshot()).toMatchObject({ activePlayerId: 'b', banksMs: { b: 300000 } });
  });

  it('завершает партию в паузе, не открывая новый ход после ухода соперника', () => {
    prepare();
    expect(loop.handleCommitMove('a', command(1, true), Date.now()).ok).toBe(true);
    const turnId = state.turnId;
    loop.onPlayerLeft('b');
    expect(latest('a')).toMatchObject({
      gameState: { turnId, phase: 'gameOver', players: [{ score: 2, inventory: { meeple: 7 } }, { score: 0, inventory: { meeple: 7 } }] },
      presentation: { kind: 'final', reason: 'forfeit', regions: [{ type: 'road', isComplete: false }] },
    });
    vi.advanceTimersByTime(10_000);
    expect(state.turnId).toBe(turnId);
    expect(loop.getClockSnapshot()?.activePlayerId).toBeNull();
    expect(state.finalizeGame()).toEqual([]);
  });

  it('сохраняет отсчёт часов при отключении отмеченной фоновой вкладки', () => {
    prepare();
    first.foreground = false;
    first.markDisconnected();
    second.markDisconnected();
    loop.onConnectionChanged();
    vi.advanceTimersByTime(10_000);
    expect(loop.getClockSnapshot()).toMatchObject({ activePlayerId: 'a', banksMs: { a: 290_000 } });
    expect(state.currentPlayer.id).toBe('a');
  });

  it('останавливает часы пустой комнаты и сразу возобновляет их при возвращении', () => {
    prepare();
    vi.advanceTimersByTime(250);
    first.isDisconnected = true;
    second.isDisconnected = true;
    loop.onConnectionChanged();
    vi.advanceTimersByTime(10_000);
    expect(loop.getClockSnapshot()).toMatchObject({ activePlayerId: null, banksMs: { a: 299750 } });
    first.isDisconnected = false;
    loop.onConnectionChanged();
    const snapshot = state.serializeForPlayer('a', state.serializePublic(loop.getClockSnapshot()));
    expect(snapshot.clock).toMatchObject({ activePlayerId: 'a', banksMs: { a: 299750 } });
  });

  it('фиксирует последний ход и итоговый счёт в двух ревизиях без ожидания анимации', () => {
    prepare(false);
    expect(loop.handleCommitMove('a', command(1, true), Date.now()).ok).toBe(true);
    vi.advanceTimersByTime(resolutionDurationMs({ unitPlaced: true, regions: [] }));
    expect(loop.handleCommitMove('b', command(-1, false), Date.now()).ok).toBe(true);
    expect(state.phase).toBe('gameOver');
    expect(latest('a')).toMatchObject({
      gameState: { phase: 'gameOver', turnOpen: false, players: [{ score: 3 }, { score: 0 }] },
      presentation: { kind: 'final', reason: 'completed', regions: [] },
    });
    expect(state.finalizeGame()).toEqual([]);
  });
  it('отклоняет фермера без дополнения и сохраняет авторитетный снимок', () => {
    roomSettings.gameConfig = { expansions: ['abbots'], showRegions: true };
    prepare(false);
    const move = command(1, false);
    move.action = { type: 'placeUnit', unitType: 'meeple', featureId: state.drawnTile!.features.find(feature => feature.type === 'field')!.id };
    const before = state.serializePublic(loop.getClockSnapshot());
    expect(loop.handleCommitMove('a', move, Date.now()).ok).toBe(false);
    expect(state.serializePublic(loop.getClockSnapshot())).toEqual(before);
  });

  it.each([true, false])('оценивает и возвращает фермера последним ходом при подсветке %s', showRegions => {
    roomSettings.gameConfig = { expansions: ['farmers'], showRegions };
    prepare(false);
    state.deck = [];
    const move = command(1, false);
    move.action = { type: 'placeUnit', unitType: 'meeple', featureId: state.drawnTile!.features.find(feature => feature.type === 'field')!.id };
    expect(loop.handleCommitMove('a', move, Date.now()).ok).toBe(true);
    expect(latest('a').presentation).toMatchObject({
      kind: 'final', regions: [{ type: 'field', isComplete: false, points: 0 }],
    });
    expect(latest('b').gameState.expansions).toEqual(latest('a').gameState.expansions);
    expect(getUnitCount(state.players[0].inventory, 'meeple')).toBe(7);
    expect([...state.board.values()].every(tile => getPlacedUnits(tile).length === 0)).toBe(true);
  });

  it('возвращает только что установленного мипла на последнем тайле', () => {
    prepare(false);
    expect(loop.handleCommitMove('a', command(1, false), Date.now()).ok).toBe(true);
    vi.advanceTimersByTime(resolutionDurationMs({ unitPlaced: false, regions: [] }));
    expect(loop.handleCommitMove('b', command(-1, true), Date.now()).ok).toBe(true);
    const moveUpdate = messages.get('b')?.mock.calls.filter(([event]) => event === 'game:state-update').at(-2)?.[1];
    expect(moveUpdate).toMatchObject({
      gameState: { players: [{ score: 0, inventory: { meeple: 7 } }, { score: 3, inventory: { meeple: 7 } }] },
      presentation: { kind: 'move', regions: [{ meeples: [{ playerId: 'b' }] }] },
    });
    expect(getPlacedUnits(state.board.get('-1,0'))).toHaveLength(0);
    expect(state.phase).toBe('gameOver');
  });

});
