/** Проверяем состояние транспорта без фонового замера и уведомления только в сетевом режиме. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { PROTOCOL_VERSION } from '@fiefdom/shared/protocol/events';
import type { GameSocket } from '@/network/socket';
import { registerConnectionHandlers } from './connectionHandlers';

const mocks = vi.hoisted(() => ({
  state: {
    roomId: null as string | null, phase: 'lobby', lobbyScreen: 'modeSelect',
    isReconnectingToRoom: false, isBrowsingRooms: false,
    _setConnectionError: vi.fn(), _setConnected: vi.fn(), _setReconnecting: vi.fn(), resumeSession: vi.fn(),
  },
  toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn(), dismissKey: vi.fn() },
}));
vi.mock('@/state/useGameStore', () => ({ useGameStore: { getState: () => mocks.state } }));
vi.mock('@/state/useToastStore', () => ({ toast: mocks.toast }));
vi.mock('@/network/persistence', () => ({ loadConnectionInfo: () => null, clearConnectionInfo: vi.fn() }));
vi.mock('./helpers', () => ({ CONNECTION_TOAST: 'connection' }));

function socketFixture() {
  const events = new EventEmitter();
  const socket = {
    id: 'socket-1', connected: true,
    on: events.on.bind(events), io: new EventEmitter(),
    timeout: vi.fn().mockReturnThis(), emitWithAck: vi.fn().mockResolvedValue(PROTOCOL_VERSION),
    emit: vi.fn(), connect: vi.fn(), disconnect: vi.fn(),
  };
  registerConnectionHandlers(socket as unknown as GameSocket);
  return { socket, events };
}

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(mocks.state, { roomId: null, phase: 'lobby', lobbyScreen: 'modeSelect', isReconnectingToRoom: false, isBrowsingRooms: false });
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

it('после подключения нет периодических запросов пинга', async () => {
  const { socket, events } = socketFixture();
  events.emit('connect');
  await vi.advanceTimersByTimeAsync(20_000);
  expect(socket.emitWithAck.mock.calls).toEqual([['net:protocol']]);
  expect(socket.emit).not.toHaveBeenCalled();
  expect(mocks.state._setConnected).toHaveBeenCalledWith(true);
});

it('локальная партия не показывает сообщения при обрыве, отказе и возврате связи', async () => {
  mocks.state.phase = 'placeTile';
  const { socket, events } = socketFixture();
  events.emit('connect');
  await vi.advanceTimersByTimeAsync(0);
  events.emit('disconnect', 'transport close');
  socket.io.emit('reconnect_failed');
  events.emit('connect_error', new Error('TOO_MANY_CONNECTIONS'));
  events.emit('connect');
  await vi.advanceTimersByTimeAsync(0);
  expect(mocks.state._setConnected).toHaveBeenCalledWith(false);
  expect(mocks.state._setConnected).toHaveBeenCalledWith(true);
  expect(mocks.toast.warning).not.toHaveBeenCalled();
  expect(mocks.toast.error).not.toHaveBeenCalled();
  expect(mocks.toast.success).not.toHaveBeenCalled();
});

it('в сетевом лобби предупреждает об обрыве и сообщает о восстановлении', async () => {
  mocks.state.lobbyScreen = 'networkLobby';
  const { events } = socketFixture();
  events.emit('connect');
  await vi.advanceTimersByTimeAsync(0);
  events.emit('disconnect', 'transport close');
  expect(mocks.toast.warning).toHaveBeenCalledWith('connection.lost', expect.objectContaining({ dedupeKey: 'connection' }));
  events.emit('connect');
  await vi.advanceTimersByTimeAsync(0);
  expect(mocks.toast.success).toHaveBeenCalledWith('connection.restored', expect.objectContaining({ dedupeKey: 'connection' }));
});

it('в сетевой партии подключение по-прежнему восстанавливает комнату', async () => {
  mocks.state.roomId = 'ABCDEF';
  mocks.state.phase = 'placeTile';
  const { events } = socketFixture();
  events.emit('disconnect', 'transport close');
  expect(mocks.toast.warning).toHaveBeenCalledTimes(1);
  events.emit('connect');
  await vi.advanceTimersByTimeAsync(0);
  expect(mocks.state.resumeSession).toHaveBeenCalledWith('ABCDEF');
});
