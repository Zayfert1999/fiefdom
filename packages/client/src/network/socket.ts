// packages/client/src/network/socket.ts
// 🌟 Обёртка над socket.io-client.
// Единственная точка создания socket-соединения.

import { logger } from '@/utils/logger';
import { PROTOCOL_VERSION } from '@fiefdom/shared/protocol/events';
import { io, type Socket } from 'socket.io-client';
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from '@fiefdom/shared/protocol/events';

// 🌟 Типизированный socket
export type GameSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

// 🌟 URL сервера: из env (VITE_SERVER_URL), по умолчанию — локальный сервер.
// Сервер должен разрешать origin клиента (см. CORS_ORIGINS на сервере).
const SERVER_URL = import.meta.env.VITE_SERVER_URL || 'http://localhost:3001';

let socket: GameSocket | null = null;

/**
 * Получить (или создать) экземпляр socket-соединения.
 * Синглтон — соединение создаётся один раз.
 */
export function getSocket(): GameSocket {
  if (!socket) {
    socket = io(SERVER_URL, {
      auth: { protocolVersion: PROTOCOL_VERSION },
      autoConnect: false,          // Подключаемся вручную через connectToServer()
      reconnection: true,          // Авто-reconnect
      reconnectionDelay: 1000,     // 1 сек между попытками
      reconnectionDelayMax: 5000,  // Максимум 5 сек
      // Сервер хранит игрока в комнате ~5 минут → пытаемся вернуться примерно столько же
      // (60 попыток × до 5 сек). 10 попыток = ~40 сек, после чего игра терялась.
      reconnectionAttempts: 60,
      transports: ['websocket', 'polling'],
    });

    socket.on('connect', () => {
      logger.info('network', 'socket-connected', 'Соединение установлено');
    });

    socket.on('disconnect', (reason) => {
      logger.info('network', 'socket-disconnected', 'Сокет отключён', {
        fields: { expected: reason === 'io client disconnect' },
      });
    });

    socket.on('connect_error', () => {
      logger.warn('network', 'socket-connect-failed', 'Ошибка подключения сокета');
    });

    socket.io.on('reconnect', () => {
      logger.info('network', 'socket-reconnected', 'Соединение восстановлено');
    });

    socket.io.on('reconnect_failed', () => {
      logger.error('network', 'socket-reconnect-failed', 'Не удалось переподключиться');
    });
  }
  return socket;
}

/**
 * Полностью разорвать соединение (при выходе из игры).
 */
export function destroySocket(): void {
  if (socket) {
    socket.disconnect();
    socket.removeAllListeners();
    socket = null;
  }
}
