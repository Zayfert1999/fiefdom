// packages/server/src/handlers/gameHandlers.ts
// 🌟 Обработчики игровых событий (commit-move, request-sync)

import type { GameServer, GameSocket } from '../types';
import type { RoomManager } from '../rooms/RoomManager';
import type { MoveAck } from '@fiefdom/shared/protocol/events';
import { getErrorMessage } from '@fiefdom/shared/protocol/errors';
import { MoveCommandSchema } from '@fiefdom/shared/protocol/schemas';
import { logger } from '../utils/logger';
import { emitError, onSafe } from '../utils/socketUtils';

export function registerGameHandlers(io: GameServer, socket: GameSocket, roomManager: RoomManager): void {

  /** Хелпер: получить комнату и игрока по socket */
  const getContext = () => {
    const { roomId, playerId } = socket.data;
    if (!roomId || !playerId) return null;
    const room = roomManager.getRoom(roomId);
    if (!room || room.players.get(playerId)?.socket !== socket) return null;
    return { room, playerId };
  };

  // ============================================
  // 🎴 ХОД: тайл + мипл одним сообщением
  //
  // Ответ — через ack-колбэк socket.io (MoveAck): клиент знает результат хода
  // детерминированно, а не по косвенным признакам. Если клиент ack не передал
  // (старая версия) — ошибка уходит событием 'error', как раньше.
  // ============================================
  onSafe(socket, 'game:commit-move', (data, ackArg) => {
    const receivedAt = Date.now();
    const ack = typeof ackArg === 'function' ? (ackArg as (result: MoveAck) => void) : null;

    const ctx = getContext();

    /** Отклонить ход: сообщить причину и вернуть клиенту актуальное состояние */
    const reject = (code: string, message?: string): void => {
      const text = message ?? getErrorMessage(code);
      if (ack) ack({ ok: false, code, message: text });
      else emitError(socket, code, text);
      // Клиент к этому моменту уже перевёл себя в фазу endTurn и ждёт ответа:
      // без ресинка он остался бы в ней навсегда
      ctx?.room.resyncPlayer(ctx.playerId);
    };

    if (!ctx) {
      logger.warn('[GameHandler]', '❌ commit-move: игрок не в комнате');
      reject('NOT_IN_ROOM');
      return;
    }
    const { room, playerId } = ctx;

    if (!room.isGameStarted) {
      reject('GAME_NOT_STARTED');
      return;
    }

    const parsed = MoveCommandSchema.safeParse(data);
    if (!parsed.success) {
      reject('INVALID_DATA');
      return;
    }

    const result = room.handleCommitMove(playerId, parsed.data, receivedAt);
    if (!result.ok) {
      reject(result.code, result.message);
      return;
    }
    ack?.(result);

  });

  // ============================================
  // 🔄 ЗАПРОС СИНХРОНИЗАЦИИ
  // Клиент вызывает, если не дождался ack хода или подозревает рассинхрон.
  // ============================================
  // ============================================
  // 👋 «Я НА МЕСТЕ»
  // Клиент шлёт при действиях игрока в свой ход (мышь/клавиши/касания, не чаще раза
  // в пару секунд). Нет активности — ход пропускается как AFK, не дожидаясь конца часов.
  // ============================================
  onSafe(socket, 'game:activity', () => {
    const ctx = getContext();
    if (!ctx) return; // молча: это фоновый сигнал, ошибка тут только шум
    ctx.room.handleActivity(ctx.playerId);
  });

  onSafe(socket, 'game:request-sync', () => {
    const ctx = getContext();
    if (!ctx) {
      emitError(socket, 'NOT_IN_ROOM');
      return;
    }
    ctx.room.resyncPlayer(ctx.playerId);
  });
}
