/** Проверяем обработчик вместе с проверкой сессии и лимитом игрока. */
import { expect, it, vi } from 'vitest';
import { registerGameHandlers } from '../src/handlers/gameHandlers';
import type { GameSocket, GameServer } from '../src/types';
import type { RoomManager } from '../src/rooms/RoomManager';

it('принимает только разрешённую реакцию текущей сессии раз в три секунды', () => {
  const handlers = new Map<string, (value: unknown) => void>();
  const socket = {
    data: { roomId: 'room', playerId: 'guest' },
    on: (name: string, callback: (value: unknown) => void) => handlers.set(name, callback),
  };
  const replacementHandlers = new Map<string, (value: unknown) => void>();
  const replacement = {
    data: { ...socket.data },
    on: (name: string, callback: (value: unknown) => void) => replacementHandlers.set(name, callback),
  };
  const connection = { socket: {}, isDisconnected: false, nextReactionAt: 0 };
  const room = {
    id: 'room', gameState: { phase: 'playing' },
    players: new Map([['guest', connection]]), broadcast: vi.fn(),
  };
  const rooms = { getRoom: (id: string) => id === room.id ? room : undefined } as unknown as RoomManager;
  registerGameHandlers({} as GameServer, socket as unknown as GameSocket, rooms);
  registerGameHandlers({} as GameServer, replacement as unknown as GameSocket, rooms);
  const send = handlers.get('game:reaction')!;
  const sendAfterReconnect = replacementHandlers.get('game:reaction')!;
  send('👍');
  connection.socket = socket;
  send({ playerId: 'host', face: '👍' });
  send('другой текст');
  room.gameState.phase = 'gameOver';
  send('👍');
  expect(room.broadcast).not.toHaveBeenCalled();
  room.gameState.phase = 'playing';
  const clock = vi.spyOn(performance, 'now').mockReturnValue(100);
  try {
    send('👏');
    expect(room.broadcast).toHaveBeenCalledWith('game:reaction', { roomId: 'room', playerId: 'guest', face: '👏' });
    connection.socket = replacement;
    clock.mockReturnValue(3099);
    sendAfterReconnect('👍');
    expect(room.broadcast).toHaveBeenCalledTimes(1);
    clock.mockReturnValue(3100);
    send('👍');
    replacement.data.roomId = 'another-room';
    sendAfterReconnect('👍');
    expect(room.broadcast).toHaveBeenCalledTimes(1);
    replacement.data.roomId = room.id;
    sendAfterReconnect('❤️');
    expect(room.broadcast).toHaveBeenCalledTimes(2);
  } finally {
    clock.mockRestore();
  }
});
