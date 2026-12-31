/** Проверка ACK восстановления, прежнего токена и повторного подключения. */
import { expect, it, vi } from 'vitest';
import { registerLobbyHandlers } from '../src/handlers/lobbyHandlers';
import { RoomManager } from '../src/rooms/RoomManager';
import { Room } from '../src/rooms/Room';
import { PlayerConnection } from '../src/state/PlayerConnection';
import type { GameServer, GameSocket } from '../src/types';
import type { ResumeAck, RoomSettings } from '@fiefdom/shared/protocol/events';

const settings: RoomSettings = {
  maxPlayers: 2, isPrivate: false, showDeadCells: true, enabledDeckView: true,
  timeControl: { baseSeconds: 300, incrementSeconds: 5 }, gameConfig: { expansions: [] },
};

function mockSocket(id: string) {
  const handlers = new Map<string, (...args: unknown[]) => void>();
  const socket = {
    id, data: {}, join: vi.fn(), leave: vi.fn(), emit: vi.fn(),
    on: (event: string, handler: (...args: unknown[]) => void) => handlers.set(event, handler),
  };
  return { socket, typed: socket as unknown as GameSocket, handlers };
}

it('повтор после потери ACK возвращает уже выпущенный токен, запрос без ACK не меняет сессию', () => {
  const rooms = new RoomManager();
  const first = mockSocket('first');
  const second = mockSocket('second');
  const third = mockSocket('third');
  const host = new PlayerConnection({ id: 'host', name: 'Host', color: '' }, first.typed);
  const room = new Room('ABCDEF', settings, host);
  rooms.addRoom(room);
  try {
    registerLobbyHandlers({} as GameServer, second.typed, rooms);
    registerLobbyHandlers({} as GameServer, third.typed, rooms);
    const request = { roomId: room.id, playerId: host.id, sessionToken: host.sessionToken };
    const send = (target: ReturnType<typeof mockSocket>, data = request): ResumeAck => {
      const ack = vi.fn<(result: ResumeAck) => void>();
      target.handlers.get('lobby:reconnect')!(data, ack);
      expect(ack).toHaveBeenCalledTimes(1);
      return ack.mock.calls[0][0];
    };
    // Без подтверждения не переносим сессию на другой сокет и не выдаём токен.
    second.handlers.get('lobby:reconnect')!(request);
    expect(host.socket).toBe(first.typed);
    expect(host.sessionToken).toBe(request.sessionToken);
    expect(second.socket.emit).not.toHaveBeenCalled();
    const result = send(second);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('Восстановление отклонено');
    expect(result.snapshot.yourSessionToken).not.toBe(request.sessionToken);
    expect(send(second)).toMatchObject({ ok: true, snapshot: { yourSessionToken: result.snapshot.yourSessionToken } });
    // Ответ не дошёл и клиент открыл новый транспорт с прежним сохранённым токеном.
    room.markPlayerDisconnected(host.id);
    expect(send(third)).toMatchObject({ ok: true, snapshot: { yourSessionToken: result.snapshot.yourSessionToken } });
    expect(host.socket).toBe(third.typed);
    expect(send(third, { ...request, sessionToken: 'invalid' })).toEqual({ ok: false, code: 'PLAYER_NOT_FOUND' });
  } finally {
    rooms.dispose();
  }
});
