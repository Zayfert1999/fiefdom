/** Применяет снимки лобби и обновления участников и настроек комнаты. */

import { protocolErrorKey } from '@/i18n/protocolError';
import { logger } from '@/utils/logger';
import type { GameSocket } from '@/network/socket';
import { useGameStore } from '@/state/useGameStore';
import { clearConnectionInfo } from '@/network/persistence';
import { toast } from '@/state/useToastStore';
import { applyServerState } from './applyServerState';
import { CONNECTION_TOAST, getPlayerName, isMe } from './helpers';
import type { RoomSnapshot, LobbyPlayer } from '@fiefdom/shared/protocol/events';


/**
 * 🌟 Применяет RoomSnapshot к клиентскому store.
 * Единая точка применения для всех сценариев:
 * - reconnect
 * - join-room
 * - game:started
 */
function applySnapshot(snapshot: RoomSnapshot): boolean {
  const store = useGameStore.getState();

  // 1. Мета-данные комнаты
  store._setRoomInfo(snapshot.roomId, snapshot.yourPlayerId);
  store._setRoomSettings(snapshot.settings);
  store._setHost(snapshot.hostId === snapshot.yourPlayerId);

  // 2. Время старта игры
  store.setGameStartTime(snapshot.gameStartTime);

  // 3. Сохраняем подключение (для надёжности)
  store._saveConnectionInfo(snapshot.yourPlayerId, snapshot.roomId, snapshot.yourSessionToken);

  // 4. Сетевой статус игроков → networkLobbyPlayers
  const lobbyPlayers: LobbyPlayer[] = snapshot.players.map(p => ({
    id: p.id,
    name: p.name,
    color: p.color,
    isReady: p.network.isReady,
    isHost: p.network.isHost,
    isDisconnected: p.network.isDisconnected,
  }));
  store._setLobbyPlayers(lobbyPlayers);

  // 5. Применяем настройки сессии
  useGameStore.setState({
    showDeadCells: snapshot.settings.showDeadCells,
    enabledDeckView: snapshot.settings.enabledDeckView,
  });

  // 6. Игровое состояние (если игра началась)
  if (snapshot.gameState) {
    if (!applyServerState(snapshot.gameState)) return false;
  } else {
    // В лобби — переключаемся на waiting
    store.resetScoreAnimations();
    store.setLobbyScreen('networkLobby');
  }

  useGameStore.setState({ isReconnectingToRoom: false });
  return true;
}

/**
 * 🌟 Регистрирует обработчики событий лобби.
 *
 * Сюда входят:
 * - room-created / room-joined — создание и присоединение
 * - room-list — список публичных комнат (браузер комнат)
 * - player-joined / player-left — изменения списка игроков
 * - player-ready — готовность
 * - player-kicked / kicked — кик игроков
 * - player-disconnected / player-reconnected — статус подключения
 * - reconnect-success / reconnect-failed — восстановление после перезагрузки/обрыва
 *
 * @param socket Типизированный socket
 */
export function registerLobbyHandlers(socket: GameSocket): void {
  // 🏠 СОЗДАНИЕ И ПРИСОЕДИНЕНИЕ К КОМНАТЕ
  socket.on('lobby:room-created', ({ roomId, playerId }) => {
    useGameStore.getState()._setRoomInfo(roomId, playerId);
    useGameStore.getState()._setHost(true);
  });

  socket.on('lobby:room-joined', ({ snapshot }) => {
    applySnapshot(snapshot);
  });

  // 🔎 БРАУЗЕР КОМНАТ
  socket.on('lobby:room-list', (rooms) => {
    useGameStore.getState()._setRoomList(rooms);
  });

  // 👥 ИЗМЕНЕНИЯ СПИСКА ИГРОКОВ
  socket.on('lobby:player-joined', (player) => {
    const store = useGameStore.getState();

    // Защита от дублей (например, повторная доставка события)
    const withoutDuplicate = store.networkLobbyPlayers.filter(p => p.id !== player.id);
    store._setLobbyPlayers([...withoutDuplicate, player]);

    toast.info('notice.joined', { values: { name: player.name } });
  });

  socket.on('lobby:player-left', ({ playerId, newHostId, reason }) => {
    const store = useGameStore.getState();

    // Имя нужно взять ДО удаления игрока из списка
    const name = getPlayerName(playerId);
    const hostChanged = store.networkLobbyPlayers.some(p => p.id === playerId && p.isHost);

    store._setLobbyPlayers(
      store.networkLobbyPlayers.filter(p => p.id !== playerId)
    );
    // timeout — игрок потерял соединение и не вернулся за 15 секунд
    toast.info(
      reason === 'timeout'
        ? 'notice.lobbyEvicted'
        : 'notice.leftRoom', { values: { name } }
    );

    if (newHostId) {
      // Хост мог смениться (ушёл прежний): обновляем флаги в списке игроков
      useGameStore.getState()._setLobbyPlayers(
        useGameStore.getState().networkLobbyPlayers.map(p => ({ ...p, isHost: p.id === newHostId }))
      );
      const iAmHost = store.playerId === newHostId;
      store._setHost(iAmHost);
      if (iAmHost) {
        toast.info('notice.hostSelf');
      } else if (!isMe(playerId)) {
        if (hostChanged) toast.info('notice.newHost', { values: { name: getPlayerName(newHostId) } });
      }
    }
  });

  // ✅ ГОТОВНОСТЬ И ХОСТ
  socket.on('lobby:player-ready', ({ playerId, isReady }) => {
    const store = useGameStore.getState();
    store._setLobbyPlayers(
      store.networkLobbyPlayers.map(p =>
        p.id === playerId ? { ...p, isReady } : p
      )
    );
  });

  socket.on('lobby:game-config-changed', ({ roomId, config }) => {
    const store = useGameStore.getState();
    if (store.roomId === roomId && store.phase === 'lobby' && store.roomSettings) {
      store._setRoomSettings({ ...store.roomSettings, gameConfig: config });
    }
  });

  // 👢 КИК ИГРОКОВ
  socket.on('lobby:player-kicked', ({ playerId }) => {
    const store = useGameStore.getState();
    const name = getPlayerName(playerId);

    store._setLobbyPlayers(
      store.networkLobbyPlayers.filter(p => p.id !== playerId)
    );
    toast.info('notice.kickedPlayer', { values: { name } });
  });

  socket.on('lobby:kicked', () => {
    const store = useGameStore.getState();
    store.leaveRoom();
    useGameStore.setState({ isReconnectingToRoom: false });
    toast.error('notice.kickedSelf', { duration: 8000 });
  });

  // 🔌 ОТКЛЮЧЕНИЕ ДРУГИХ ИГРОКОВ (лобби + игра)
  socket.on('lobby:player-disconnected', ({ playerId }) => {
    const store = useGameStore.getState();

    // Обновляем список лобби (для экрана ожидания и карточек игроков в HUD)
    store._setLobbyPlayers(
      store.networkLobbyPlayers.map(p =>
        p.id === playerId ? { ...p, isDisconnected: true } : p
      )
    );

    if (!isMe(playerId)) {
      // В лобби у отключившегося есть 15 секунд, чтобы вернуться, — потом его исключат
      const inLobby = useGameStore.getState().phase === 'lobby';
      toast.warning(
        inLobby
          ? 'notice.disconnectEvict'
          : 'notice.disconnected',
        { values: { name: getPlayerName(playerId), seconds: 15 }, dedupeKey: `player-connection:${playerId}` },
      );
    }
  });

  socket.on('lobby:player-reconnected', ({ playerId }) => {
    const store = useGameStore.getState();

    // Обновляем список лобби
    store._setLobbyPlayers(
      store.networkLobbyPlayers.map(p =>
        p.id === playerId ? { ...p, isDisconnected: false } : p
      )
    );

    if (!isMe(playerId)) {
      const key = store.phase === 'lobby' ? 'notice.rejoinedRoom' : 'notice.rejoined';
      toast.success(key, { values: { name: getPlayerName(playerId) }, dedupeKey: `player-connection:${playerId}` });
    }
  });

  // 🔄 ВОССТАНОВЛЕНИЕ ПОСЛЕ ПЕРЕЗАГРУЗКИ / ОБРЫВА СВЯЗИ
  socket.on('lobby:reconnect-success', ({ snapshot }) => {
    const state = useGameStore.getState();
    if (!state.isReconnectingToRoom || (state.roomId && state.roomId !== snapshot.roomId)) return;
    logger.info('network', 'network-game-resumed', 'Сетевая партия восстановлена');
    if (!applySnapshot(snapshot)) return;
    toast.success(snapshot.gameState ? 'notice.backInGame' : 'notice.backInRoom', { dedupeKey: CONNECTION_TOAST });
  });

  socket.on('lobby:reconnect-failed', (failure) => {
    logger.warn('network', 'room-resume-failed', 'Не удалось восстановиться');
    const store = useGameStore.getState();
    if (!store.isReconnectingToRoom) return;
    const wasInRoom = store.roomId !== null;

    // Сессия недействительна — забываем её, иначе будем пытаться вечно
    clearConnectionInfo();
    store.setActiveGame(null);
    useGameStore.setState({ isReconnectingToRoom: false });

    if (wasInRoom) {
      // Обрыв связи посреди игры/лобби, а вернуться некуда → в главное меню
      store.exitToLobby();
    }
    const key = 'code' in failure ? protocolErrorKey(failure.code) : 'errors.resumeRoom';
    store.setReconnectError(key);
    toast.error(key, { dedupeKey: CONNECTION_TOAST, duration: 8000 });
  });
}
