/** Интеграционные проверки игрового цикла, версии снимков и часов с управляемым временем. */
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyMove } from '@fiefdom/shared/game/applyMove';
import { resolutionDurationMs } from '@fiefdom/shared/game/animationTiming';
import type { MoveCommand, RoomSettings, ServerToClientEvents } from '@fiefdom/shared/protocol/events';
import { PlayerConnection } from '../src/state/PlayerConnection';
import { ServerGameState } from '../src/state/ServerGameState';
import { RoomBroadcaster } from '../src/rooms/RoomBroadcaster';
import { RoomGameLoop } from '../src/rooms/RoomGameLoop';
import { logger } from '../src/utils/logger';

type StateMessage = Parameters<ServerToClientEvents['game:state-update']>[0];
const timeControl = { baseSeconds: 300, incrementSeconds: 3 };
const settings: RoomSettings = {
  maxPlayers: 2, isPrivate: false, showRegions: true, showDeadCells: true, enabledDeckView: true,
  timeControl, gameConfig: { expansions: [] },
};

let loop: RoomGameLoop;
let state: ServerGameState;
let broadcaster: RoomBroadcaster;
let first: PlayerConnection;
let second: PlayerConnection;
let messages: Map<string, ReturnType<typeof vi.spyOn<PlayerConnection, 'emit'>>>;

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
  meeple: withMeeple ? { featureId: 'road_s' } : null,
});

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
    loop = new RoomGameLoop(players, state, broadcaster, settings);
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
    const direct = applyMove(state, 'a', move.tile, 'road_s');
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
    vi.advanceTimersByTime(resolutionDurationMs({ meeplePlaced: true, regionCount: 0 }));
    expect(loop.getClockSnapshot()?.activePlayerId).toBe('b');
    expect(loop.handleCommitMove('a', move, Date.now())).toEqual(ack);

    const close = command(-1, false);
    const closeAck = loop.handleCommitMove('b', close, Date.now());
    expect(closeAck.ok).toBe(true);
    expect(latest('a')).toMatchObject({
      gameState: { players: [{ score: 3, meepleCount: 8 }, { score: 0, meepleCount: 8 }], turnOpen: false },
      presentation: { kind: 'move', regions: [{ points: 3 }] },
    });
    expect(latest('b').gameState.board['1,0'].meeple).toBeUndefined();
    vi.advanceTimersByTime(500);
    second.isDisconnected = true;
    loop.onConnectionChanged();
    second.isDisconnected = false;
    loop.onConnectionChanged();
    const restored = state.serializeForPlayer('b', state.serializePublic(loop.getClockSnapshot()));
    expect(restored).toMatchObject({ turnOpen: false, clock: { activePlayerId: null, banksMs: { a: 302750, b: 303000 } } });
    expect(loop.handleCommitMove('b', close, Date.now())).toEqual(closeAck);
    expect(state.players[0].score).toBe(3);
    vi.advanceTimersByTime(resolutionDurationMs({ meeplePlaced: false, regionCount: 1 }) - 500);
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
    expect(loop.handleCommitMove('a', { ...move, tile: { ...move.tile }, meeple: { featureId: 'road_s' } }, Date.now())).toEqual(ack);
    for (const changed of [
      { ...move, tile: { ...move.tile, x: -1 } },
      { ...move, tile: { ...move.tile, rotation: 270 as const } },
      { ...move, meeple: null },
      { ...move, turnId: move.turnId + 1 },
    ]) expect(loop.handleCommitMove('a', changed, Date.now())).toMatchObject({ ok: false, code: 'COMMAND_CONFLICT' });
    expect(state.serializePublic(loop.getClockSnapshot())).toEqual(before);
    expect(messages.get('a')?.mock.calls.length).toBe(published);
  });

  it('не запускает часы нового хода, пока вся комната отключена', () => {
    prepare();
    expect(loop.handleCommitMove('a', command(1, false), Date.now()).ok).toBe(true);
    first.isDisconnected = true;
    second.isDisconnected = true;
    loop.onConnectionChanged();

    vi.advanceTimersByTime(resolutionDurationMs({ meeplePlaced: false, regionCount: 0 }) + 1500);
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
      gameState: { turnId, phase: 'gameOver', players: [{ score: 2, meepleCount: 8 }, { score: 0, meepleCount: 8 }] },
      presentation: { kind: 'final', reason: 'forfeit', regions: [{ type: 'road', isComplete: false }] },
    });
    vi.advanceTimersByTime(10_000);
    expect(state.turnId).toBe(turnId);
    expect(loop.getClockSnapshot()?.activePlayerId).toBeNull();
    expect(state.finalizeGame()).toEqual([]);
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
    vi.advanceTimersByTime(resolutionDurationMs({ meeplePlaced: true, regionCount: 0 }));
    expect(loop.handleCommitMove('b', command(-1, false), Date.now()).ok).toBe(true);
    expect(state.phase).toBe('gameOver');
    expect(latest('a')).toMatchObject({
      gameState: { phase: 'gameOver', turnOpen: false, players: [{ score: 3 }, { score: 0 }] },
      presentation: { kind: 'final', reason: 'completed', regions: [] },
    });
    expect(state.finalizeGame()).toEqual([]);
  });
  it('возвращает крестьянина при финальной оценке, если последний тайл ничего не замкнул', () => {
    prepare(false);
    state.deck = [];
    const move = command(1, false);
    move.meeple = { featureId: state.drawnTile!.features.find(feature => feature.type === 'field')!.id };
    expect(loop.handleCommitMove('a', move, Date.now()).ok).toBe(true);
    expect(latest('a').presentation).toMatchObject({
      kind: 'final', regions: [{ type: 'field', isComplete: false, points: 0 }],
    });
    expect(state.players[0].meepleCount).toBe(8);
    expect([...state.board.values()].every(tile => !tile.meeple)).toBe(true);
  });

  it('возвращает только что установленного мипла на последнем тайле', () => {
    prepare(false);
    expect(loop.handleCommitMove('a', command(1, false), Date.now()).ok).toBe(true);
    vi.advanceTimersByTime(resolutionDurationMs({ meeplePlaced: false, regionCount: 0 }));
    expect(loop.handleCommitMove('b', command(-1, true), Date.now()).ok).toBe(true);
    const moveUpdate = messages.get('b')?.mock.calls.filter(([event]) => event === 'game:state-update').at(-2)?.[1];
    expect(moveUpdate).toMatchObject({
      gameState: { players: [{ score: 0, meepleCount: 8 }, { score: 3, meepleCount: 8 }] },
      presentation: { kind: 'move', regions: [{ meeples: [{ playerId: 'b' }] }] },
    });
    expect(state.board.get('-1,0')?.meeple).toBeUndefined();
    expect(state.phase).toBe('gameOver');
  });

});
