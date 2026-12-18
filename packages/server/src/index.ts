// packages/server/src/index.ts
// 🌟 Точка входа сервера: HTTP + Socket.IO + регистрация handlers

import express from 'express';
import { createServer, type IncomingMessage, type ServerResponse } from 'http';
import { Server } from 'socket.io';
import { PROTOCOL_VERSION } from '@fiefdom/shared/protocol/events';
import type { ClientToServerEvents, ServerToClientEvents } from '@fiefdom/shared/protocol/events';
import type { InterServerEvents, SocketData } from './types';
import cors from 'cors';
import { RoomManager } from './rooms/RoomManager';
import { registerLobbyHandlers } from './handlers/lobbyHandlers';
import { registerGameHandlers } from './handlers/gameHandlers';
import { registerRoomBrowserHandlers, bindRoomBrowserBroadcast } from './handlers/roomBrowserHandlers';
import { registerSystemHandlers } from './handlers/systemHandlers';
import { logger } from './utils/logger';
import { ipGuard, getClientIp } from './utils/ipGuard';

// 🌟 Разрешённые источники. Для продакшена: CORS_ORIGINS="https://game.example.com,https://example.github.io"
const ALLOWED_ORIGINS = (process.env.CORS_ORIGINS ?? 'http://localhost:5173,http://127.0.0.1:5173')
  .split(',')
  .map(origin => origin.trim())
  .filter(Boolean);

const app = express();
// REST и Socket.IO используют один и тот же список источников
app.use(cors({ origin: ALLOWED_ORIGINS }));

// Проверка готовности для балансировщика использует отдельный маршрут вне лимита REST.
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// 🛡️ Частота HTTP-запросов с одного адреса
app.use((req, res, next) => {
  if (ipGuard.allowHttpRequest(getClientIp(req.socket.remoteAddress, req.headers))) return next();
  res.status(429).json({ error: 'Слишком много запросов' });
});

const httpServer = createServer(app);
const io = new Server<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>(httpServer, {
  cors: {
    origin: ALLOWED_ORIGINS,
    methods: ['GET', 'POST'],
  },
  // Сообщения протокола крошечные; по умолчанию (1 МБ) один клиент мог бы засыпать сервер крупными пакетами
  maxHttpBufferSize: 64 * 1024,
});

// Engine.IO проверяет Origin и при первом запросе, и при переходе с polling на WebSocket.
io.engine.use((req: IncomingMessage, _res: ServerResponse, next: (error?: Error) => void) => {
  const { origin } = req.headers;
  if (origin === undefined || ALLOWED_ORIGINS.includes(origin)) return next();
  next(new Error('Origin is not allowed'));
});

// 🛡️ Лимит одновременных соединений с одного IP
io.use((socket, next) => {
  if (socket.handshake.auth.protocolVersion !== PROTOCOL_VERSION) return next(new Error('PROTOCOL_MISMATCH'));
  const ip = getClientIp(socket.handshake.address, socket.handshake.headers);
  if (!ipGuard.tryAcquireConnection(ip)) {
    logger.warn('[Server]', `🚫 Отклонено соединение: слишком много подключений с одного адреса`);
    return next(new Error('TOO_MANY_CONNECTIONS'));
  }
  socket.data.ip = ip;
  // Освобождаем слот по закрытию транспорта (engine.io 'close' срабатывает всегда,
  // в отличие от socket 'disconnect', который не приходит, если клиент ушёл до завершения рукопожатия)
  socket.conn.once('close', () => ipGuard.releaseConnection(ip));
  next();
});

const roomManager = new RoomManager();

// 🌟 Изменения в списке комнат → рассылка подписчикам браузера комнат
bindRoomBrowserBroadcast(io, roomManager);

// 🌟 Список публичных комнат (REST-вариант того же списка, что приходит по сокету)
app.get('/api/rooms', (_req, res) => {
  res.json(roomManager.listPublicRooms());
});

// 🌟 Подключения
io.on('connection', (socket) => {
  logger.info('[Server]', `🔌 Клиент подключился: ${socket.id}`);

  registerLobbyHandlers(io, socket, roomManager);
  registerGameHandlers(io, socket, roomManager);
  registerRoomBrowserHandlers(io, socket, roomManager);
  registerSystemHandlers(io, socket);
  socket.on('net:protocol', ack => { if (typeof ack === 'function') ack(PROTOCOL_VERSION); });
});

const PORT = Number(process.env.PORT || 3001);
httpServer.listen(PORT, '0.0.0.0', () => {
  logger.info('[Server]', `🚀 Запущен на http://0.0.0.0:${PORT}`);
  logger.info('[Server]', `🔌 Socket.IO готов к подключениям (CORS: ${ALLOWED_ORIGINS.join(', ')})`);
});

// ============================================
// 🛑 GRACEFUL SHUTDOWN
// Останавливаем таймеры комнат и интервалы, закрываем соединения.
// ============================================
let shuttingDown = false;
const shutdown = (signal: string): void => {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info('[Server]', `🛑 Получен ${signal} — остановка сервера`);

  roomManager.dispose();
  ipGuard.dispose();
  io.close(() => process.exit(0));

  // Страховка: если соединения не закрылись — выходим принудительно
  setTimeout(() => process.exit(1), 5000).unref();
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
