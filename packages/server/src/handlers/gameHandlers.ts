/** Обрабатывает игровые команды, запросы синхронизации и реакции игроков. */

import type { GameServer, GameSocket } from '../types';
import type { RoomManager } from '../rooms/RoomManager';
import { isReaction, REACTION_MS, type MoveAck } from '@fiefdom/shared/protocol/events';
import { MoveCommandSchema } from '@fiefdom/shared/protocol/schemas';
import { logger } from '../utils/logger';
import { emitError, onSafe } from '../utils/socketUtils';
import { pushPublicKey } from '../rooms/RoomNotifications';

export function registerGameHandlers(io: GameServer, socket: GameSocket, roomManager: RoomManager): void {

  /** Хелпер: получить комнату и игрока по socket */
  const getContext = () => {
    const { roomId, playerId } = socket.data;
    if (!roomId || !playerId) return null;
    const room = roomManager.getRoom(roomId);
    if (!room || room.players.get(playerId)?.socket !== socket) return null;
    return { room, playerId };
  };

  onSafe(socket, 'push:config', ack => { if (typeof ack === 'function') ack(pushPublicKey); });
  onSafe(socket, 'push:presence', foreground => {
    const ctx = getContext();
    const connection = ctx?.room.players.get(ctx.playerId);
    if (connection && typeof foreground === 'boolean') connection.foreground = foreground;
  });
  onSafe(socket, 'push:subscribe', (subscription, ack) => {
    const ctx = getContext();
    if (typeof ack === 'function') ack(ctx?.room.notifications.subscribe(ctx.playerId, subscription) ?? false);
  });
  onSafe(socket, 'push:unsubscribe', (endpoint, ack) => {
    const ctx = getContext();
    if (typeof endpoint === 'string') ctx?.room.notifications.unsubscribe(ctx.playerId, endpoint);
    if (typeof ack === 'function') ack();
  });

  onSafe(socket, 'game:reaction', face => {
    const ctx = getContext();
    if (!ctx || ctx.room.gameState.phase !== 'playing' || !isReaction(face)) return;
    const { room, playerId } = ctx;
    const connection = room.players.get(playerId);
    if (!connection || connection.isDisconnected) return;
    const now = performance.now();
    if (now < connection.nextReactionAt) return;
    connection.nextReactionAt = now + REACTION_MS;
    room.broadcast('game:reaction', { roomId: room.id, playerId, face });
  });

  // Результат хода возвращается через ACK; без колбэка ошибка отправляется событием.
  onSafe(socket, 'game:commit-move', (data, ackArg) => {
    const receivedAt = Date.now();
    const ack = typeof ackArg === 'function' ? (ackArg as (result: MoveAck) => void) : null;

    const ctx = getContext();

    /** Отклонить ход: сообщить причину и вернуть клиенту актуальное состояние */
    const reject = (code: string): void => {
      if (ack) ack({ ok: false, code });
      else emitError(socket, code);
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
      reject(result.code);
      return;
    }
    ack?.(result);

  });

  // Активность сбрасывает таймер AFK; сигнал не чаще раза в пару секунд.
  onSafe(socket, 'game:activity', () => {
    const ctx = getContext();
    if (!ctx) return; // молча: это фоновый сигнал, ошибка тут только шум
    ctx.room.handleActivity(ctx.playerId);
  });

  // Клиент запрашивает снимок при потере ACK или рассинхронизации.
  onSafe(socket, 'game:request-sync', () => {
    const ctx = getContext();
    if (!ctx) {
      emitError(socket, 'NOT_IN_ROOM');
      return;
    }
    ctx.room.resyncPlayer(ctx.playerId);
  });
}
