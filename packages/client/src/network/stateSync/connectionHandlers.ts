// packages/client/src/network/stateSync/connectionHandlers.ts
// 🌟 Обработчики событий подключения и сессии.
// connect / disconnect / reconnect / session:active-games

import { PROTOCOL_VERSION } from '@fiefdom/shared/protocol/events';
import { getErrorMessage } from '@fiefdom/shared/protocol/errors';
import type { GameSocket } from '@/network/socket';
import { useGameStore } from '@/state/useGameStore';
import { loadConnectionInfo } from '@/network/persistence';
import { toast } from '@/state/useToastStore';
import { netLog } from '@/network/netLog';

/** Ключ дедупликации для toast-ов статуса соединения (один toast, а не стопка) */
const CONNECTION_TOAST = 'connection';

/**
 * 🌟 Регистрирует обработчики событий подключения.
 *
 * Сюда входят:
 * - connect / disconnect — базовые события socket.io
 * - reconnect_attempt / reconnect / reconnect_failed — авто-reconnect
 * - connect_error — ошибки подключения
 * - session:active-games — проверка активных игр (кнопка "Продолжить")
 *
 * ВАЖНО: socket.io при обрыве создаёт на сервере НОВЫЙ сокет — он не состоит
 * в комнате игры. Поэтому в обработчике connect клиент сам возвращается в комнату
 * (lobby:reconnect) и возобновляет подписку на список комнат.
 *
 * @param socket Типизированный socket
 */
export function registerConnectionHandlers(socket: GameSocket): void {
  // Было ли хотя бы одно успешное подключение (чтобы отличить первое connect от повторного)
  let hasConnectedBefore = false;

  // ============================================
  // 📶 ПИНГ (индикатор задержки в главном меню)
  // ============================================
  let pingTimer: ReturnType<typeof setInterval> | null = null;

  const measurePing = (): void => {
    const startedAt = performance.now();
    // timeout: нет ответа за 4 с → пинг неизвестен (null)
    socket.timeout(4000).emit('net:ping', (err: Error | null) => {
      useGameStore.getState().setServerPing(err ? null : Math.round(performance.now() - startedAt));
    });
  };

  const startPing = (): void => {
    stopPing();
    measurePing();
    pingTimer = setInterval(measurePing, 5000);
  };

  const stopPing = (): void => {
    if (pingTimer !== null) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
    useGameStore.getState().setServerPing(null);
  };

  // ============================================
  // 🔌 БАЗОВЫЕ СОБЫТИЯ ПОДКЛЮЧЕНИЯ
  // ============================================
  const incompatible = () => {
    const message = getErrorMessage('PROTOCOL_MISMATCH');
    socket.disconnect();
    useGameStore.getState()._setConnectionError(message);
    toast.error(message, { dedupeKey: CONNECTION_TOAST, duration: 0 });
  };

  socket.on('connect', async () => {
    const connectionId = socket.id;
    const version = await socket.timeout(3000).emitWithAck('net:protocol').catch(() => null);
    if (!socket.connected || socket.id !== connectionId) return;
    if (version !== PROTOCOL_VERSION) {
      incompatible();
      return;
    }
    const store = useGameStore.getState();
    store._setConnected(true);
    store._setConnectionError(null);

    // Повторное подключение → сообщаем, что связь вернулась
    if (hasConnectedBefore) {
      toast.success('Связь с сервером восстановлена', { dedupeKey: CONNECTION_TOAST });
    }
    hasConnectedBefore = true;

    if (store.roomId && store.playerId && store.sessionToken) {
      useGameStore.setState({ isReconnectingToRoom: true });
      // 🌟 Мы были в комнате → просим сервер вернуть нас на место.
      // Ответ: lobby:reconnect-success (снапшот) или lobby:reconnect-failed.
      netLog(`🔄 [StateSync] Связь восстановлена — возвращаемся в комнату ${store.roomId}`);
      socket.emit('lobby:reconnect', {
        playerId: store.playerId,
        roomId: store.roomId,
        sessionToken: store.sessionToken,
      });
    } else {
      // Не в комнате — проверяем, нет ли незавершённой игры (кнопка «Продолжить»)
      const saved = loadConnectionInfo();
      if (saved) {
        socket.emit('session:check-active', {
          playerId: saved.playerId,
          sessionToken: saved.sessionToken,
        });
      }
    }

    // 🌟 Браузер комнат был открыт → у нового сокета подписки нет, подписываемся заново
    if (store.isBrowsingRooms) {
      socket.emit('lobby:subscribe-rooms');
    }

    startPing();
  });

  socket.on('disconnect', (reason) => {
    useGameStore.getState()._setConnected(false);
    stopPing();

    // Намеренное отключение (destroySocket) — не повод для тревоги
    if (reason === 'io client disconnect') return;

    toast.warning('Связь с сервером потеряна. Переподключение…', {
      dedupeKey: CONNECTION_TOAST,
      duration: 0, // висит, пока связь не вернётся (заменится toast-ом «восстановлена»)
    });

    // Сервер сам закрыл соединение — автоматического reconnect у socket.io в этом случае нет
    if (reason === 'io server disconnect') {
      socket.connect();
    }
  });

  // ============================================
  // 🔄 АВТО-ПЕРЕПОДКЛЮЧЕНИЕ (socket.io manager)
  // ============================================
  socket.io.on('reconnect_attempt', () => {
    useGameStore.getState()._setReconnecting(true);
  });

  socket.io.on('reconnect', () => {
    useGameStore.getState()._setReconnecting(false);
  });

  socket.io.on('reconnect_failed', () => {
    useGameStore.getState()._setReconnecting(false);
    useGameStore.getState()._setConnectionError('Не удалось переподключиться к серверу');
    toast.error('Не удалось переподключиться к серверу. Обновите страницу.', {
      dedupeKey: CONNECTION_TOAST,
      duration: 0,
    });
  });

  // ============================================
  // ⚠️ ОШИБКИ ПОДКЛЮЧЕНИЯ
  // (без toast-а: во время переподключения они приходят пачкой,
  //  а состояние уже отображает toast «связь потеряна»)
  // ============================================
  socket.on('connect_error', (error) => {
    useGameStore.getState()._setConnectionError(error.message);

    if (error.message === 'PROTOCOL_MISMATCH') {
      incompatible();
      return;
    }

    // Сервер отклонил соединение: с этого адреса уже открыто слишком много подключений
    if (error.message === 'TOO_MANY_CONNECTIONS') {
      toast.error('Слишком много подключений с вашего адреса. Закройте лишние вкладки.', {
        dedupeKey: 'too-many-connections',
        duration: 8000,
      });
    }
  });

  // ============================================
  // 🔍 ПРОВЕРКА АКТИВНЫХ ИГР (кнопка "Продолжить")
  // ============================================
  socket.on('session:active-games', ({ game }) => {
    netLog(`🔍 [StateSync] Активная игра: ${game ? game.roomId : 'нет'}`);
    useGameStore.getState().setActiveGame(game);
  });
}
