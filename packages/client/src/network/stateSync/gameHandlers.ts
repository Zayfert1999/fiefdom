// События сетевой игры. Старт и обновления применяются после проверки состава партии.
// Подтверждённые итоги отмечают завершение партии в клиентском состоянии.
// Один снимок с ревизией передаёт доску, часы и необязательный результат для Presentation.

import { getPlacedUnits } from '@fiefdom/shared/game/placedUnits';
import { MEEPLE_UNIT_ID } from '@fiefdom/shared/game/unitInventory';
import { logger } from '@/utils/logger';
import type { GameSocket } from '@/network/socket';
import { useGameStore } from '@/state/useGameStore';
import { toast } from '@/state/useToastStore';
import { protocolErrorKey } from '@/i18n/protocolError';
import { applyServerState } from './applyServerState';
import { getPlayerName, isMe } from './helpers';


/**
 * 🌟 Мы сейчас в сетевой комнате?
 * После выхода (roomId === null) в пути могут оставаться игровые события —
 * без этой проверки state-update «выдёргивал» бы игрока из меню обратно на поле.
 */
const inGame = (gameId: string): boolean => {
  const state = useGameStore.getState();
  return !!state.roomId && !state.isReconnectingToRoom && state.isConnected && state.serverVersion?.gameId === gameId;
};

/** Пороги предупреждений «на часах осталось…» (секунды, по убыванию) */
const CLOCK_WARNING_THRESHOLDS_SEC = [60, 30, 10];

/** Мой банк при прошлом timer-update (для обнаружения пересечения порога) */
let lastWarnedBankMs: number | null = null;

/** Применяет снимки игры и запускает показ только для новой версии партии. */
export function registerGameHandlers(socket: GameSocket): void {
  // 🎮 НАЧАЛО ИГРЫ
  socket.on('game:started', ({ snapshot }) => {
    logger.info('network', 'network-game-started', 'Сетевая партия началась');

    const store = useGameStore.getState();

    if (store.roomId !== snapshot.roomId || store.serverVersion) return;

    // 1. Мета-данные комнаты
    store._setRoomInfo(snapshot.roomId, snapshot.yourPlayerId);
    store._setRoomSettings(snapshot.settings);
    store._setHost(snapshot.hostId === snapshot.yourPlayerId);

    // 2. Время старта игры
    store.setGameStartTime(snapshot.gameStartTime);
    useGameStore.setState({ timedOutPlayerIds: [], clockSnapshot: null });

    // 3. Сохраняем подключение
    store._saveConnectionInfo(snapshot.yourPlayerId, snapshot.roomId, snapshot.yourSessionToken);

    // 4. Сетевой статус игроков → networkLobbyPlayers
    store._setLobbyPlayers(
      snapshot.players.map(p => ({
        id: p.id,
        name: p.name,
        color: p.color,
        isReady: p.network.isReady,
        isHost: p.network.isHost,
        isDisconnected: p.network.isDisconnected,
      }))
    );

    // 5. Игровое состояние
    if (snapshot.gameState && !applyServerState(snapshot.gameState)) return;

    toast.success('notice.started', { dedupeKey: 'game-start' });
  });

  // 🔄 ОБНОВЛЕНИЕ СОСТОЯНИЯ
  socket.on('game:state-update', ({ roomId, gameState, presentation, resync }) => {
    const state = useGameStore.getState();
    const version = state.serverVersion;
    if (state.roomId !== roomId || version?.gameId !== gameState.gameId ||
        !state.isConnected || state.isReconnectingToRoom || gameState.revision < version.revision) return;
    if (!resync && gameState.revision === version.revision) return;

    if (!applyServerState(gameState, resync ? undefined : presentation, !resync)) return;
    if (resync) return;

    if (version.turnId !== gameState.turnId) {
      toast.dismissKey('afk-warning');
      if (gameState.drawnTile) {
        toast.info('notice.yourTurn', { dedupeKey: 'your-turn', duration: 2500, priority: true });
      }
    }
    if (presentation?.kind === 'move') {
      toast.dismissKey('game-start');
      logger.info('game', 'network-board-advanced', 'Сетевой ход принят', {
        fields: { tiles: useGameStore.getState().board.size },
      });
      if (!isMe(presentation.playerId)) {
        const name = getPlayerName(presentation.playerId);
        const [unit] = getPlacedUnits(presentation.placedTile);
        const key = !unit ? 'notice.placedTile' : unit.unitType === MEEPLE_UNIT_ID ? 'notice.placedMeeple'
          : unit.unitType === 'abbot' ? 'notice.placedAbbot' : 'notice.placedPiece';
        const { x, y } = presentation.placedTile;
        toast.info(key, {
          values: { name },
          tile: { gameId: gameState.gameId, tileKey: `${x},${y}` },
          duration: 6000,
        });
      }
    }
    if (presentation?.kind === 'final') {
      void state.whenScoreAnimationsIdle().then(completed => {
        const current = useGameStore.getState();
        if (!completed || current.roomId !== roomId || current.serverVersion?.gameId !== gameState.gameId ||
            current.serverVersion.revision !== gameState.revision || !current.isConnected || current.isReconnectingToRoom) return;
        useGameStore.setState({ phase: 'gameOver', gameEndTime: Date.now(), placementAnimation: null });
        if (presentation.reason === 'forfeit') {
          toast.warning('notice.forfeit', { duration: 8000 });
        } else if (presentation.reason === 'abandoned') {
          toast.warning('notice.abandoned', { duration: 8000 });
        }
      });
    }
  });

  // ⏰ ХОД ПРОПУЩЕН СЕРВЕРОМ
  socket.on('game:turn-skipped', ({ gameId, playerId, reason, missedTurns, maxMissedTurns }) => {
    if (!inGame(gameId)) return;

    // Тайл из руки выброшен; missedTurns — сколько ходов подряд пропущено (maxMissedTurns → выбывает)
    const me = isMe(playerId);
    if (me) toast.dismissKey('afk-warning');
    const values = { name: getPlayerName(playerId), missed: missedTurns, max: maxMissedTurns };

    if (reason === 'absent') {
      // Своё отключение игрок и так видит (связь потеряна) — сообщаем только остальным
      if (!me) toast.warning('notice.skippedOffline', { values });
    } else if (reason === 'afk') {
      toast.warning(
        me ? 'notice.skippedSelf' : 'notice.skippedPlayer',
        { values, dedupeKey: me ? 'turn-timer' : undefined }
      );
    }
  });

  // Предупреждение лично мне: бездействую, ход скоро пропустят
  socket.on('game:afk-warning', ({ gameId, turnId, secondsLeft }) => {
    if (!inGame(gameId) || useGameStore.getState().serverVersion?.turnId !== turnId) return;
    toast.warning('notice.afk', {
      values: { count: secondsLeft },
      dedupeKey: 'afk-warning',
      duration: 5000,
    });
  });

  // 🚪 ИГРОК ВЫБЫЛ ИЗ ИГРЫ
  socket.on('game:player-abandoned', ({ gameId, playerId, reason }) => {
    if (!inGame(gameId)) return;

    // ⏰ У игрока закончился банк на часах: ходить он больше не может, но наблюдает за партией
    if (reason === 'timeout') {
      useGameStore.getState().markPlayerTimedOut(playerId);
      if (isMe(playerId)) {
        toast.warning('notice.timedOutSelf', {
          dedupeKey: 'abandoned-self',
          duration: 10000,
        });
      } else {
        toast.warning('notice.timedOutPlayer', { values: { name: getPlayerName(playerId) }, duration: 7000 });
      }
      return;
    }

    if (isMe(playerId)) {
      // Выбыли, оставаясь на связи (например, 3 пропуска по бездействию): партию можно досматривать
      if (reason === 'missed-turns') {
        toast.error('notice.eliminatedSelf', {
          dedupeKey: 'abandoned-self',
          duration: 10000,
        });
      }
      return;
    }

    const name = getPlayerName(playerId);
    toast.warning(
      reason === 'left' ? 'notice.leftGame' : 'notice.eliminatedPlayer',
      { values: { name }, duration: 6000 }
    );
  });

  // ⏱️ ОБНОВЛЕНИЕ ТАЙМЕРА
  socket.on('game:timer-update', ({ gameId, turnId, revision, banksMs, activePlayerId }) => {
    const store = useGameStore.getState();
    if (!inGame(gameId) || !store.serverVersion ||
        store.serverVersion.turnId !== turnId || store.serverVersion.revision !== revision) return;

    // Снимок часов для GameHUD. Остаток у активного игрока интерфейс досчитывает сам
    // от receivedAt — часы клиента и сервера синхронизировать не нужно.
    store.setClockSnapshot({ banksMs, activePlayerId, receivedAt: Date.now() });

    // Предупреждения «на часах осталось…» — только мне и только в мой ход
    if (activePlayerId === null || !isMe(activePlayerId)) {
      lastWarnedBankMs = null;
      return;
    }
    const bank = banksMs[activePlayerId] ?? 0;
    const prev = lastWarnedBankMs;
    lastWarnedBankMs = bank;
    if (prev === null) return;

    for (const thresholdSec of CLOCK_WARNING_THRESHOLDS_SEC) {
      const t = thresholdSec * 1000;
      if (prev > t && bank <= t) {
        toast.warning(
          thresholdSec >= 60 ? 'notice.clockMinute' : 'notice.clockSeconds',
          { values: { count: thresholdSec >= 60 ? thresholdSec / 60 : thresholdSec }, dedupeKey: 'clock-warning', duration: 3000 }
        );
        break;
      }
    }
  });

  socket.on('error', ({ code, detail }) => {
    logger.error('network', 'server-request-failed', 'Сервер отклонил запрос');
    toast.error(protocolErrorKey(code, detail), { dedupeKey: `error:${code}` });
  });
}
