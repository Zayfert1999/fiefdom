/** Состояние подключения и комнаты, отправка игровых намерений и обработка подтверждений. */

import { logger } from '@/utils/logger';
import type { StateCreator } from 'zustand';
import type {
  RoomSettings,
  LobbyPlayer,
  RoomInfo,
  MoveCommand,
  TurnIdentity,
  ResumeAck,
  RoomSnapshot,
} from '@fiefdom/shared/protocol/events';
import { getSocket, destroySocket, type GameSocket } from '@/network/socket';
import { toast } from '@/state/useToastStore';
import { generateGameSeed } from '@fiefdom/shared/prng/seedRandom';
import { protocolErrorKey } from '@/i18n/protocolError';
import type { GameConfig } from '@fiefdom/shared/game/gameConfig';
import type { GameStore } from '../useGameStore';
import { applySnapshot, registerStateSync, unregisterStateSync } from '@/network/stateSync';
import { CONNECTION_TOAST } from '@/network/stateSync/helpers';
import {
  saveConnectionInfo,
  loadConnectionInfo,
  clearConnectionInfo,
} from '@/network/persistence';

import { audioManager } from '@/audio/audioManager';

const MOVE_REJECTION_CODES = new Set([
  'INVALID_ACTION', 'INVALID_DATA', 'GAME_NOT_STARTED', 'NOT_YOUR_TURN', 'NO_TILE_DRAWN',
  'CELL_OCCUPIED', 'INVALID_PLACEMENT', 'NO_MEEPLES', 'FEATURE_NOT_FOUND', 'FEATURE_OCCUPIED',
]);



/** Сколько ждём подтверждения хода от сервера */
const COMMIT_ACK_TIMEOUT_MS = 8000;
const RESUME_ACK_TIMEOUT_MS = 8000;
const INVALID_SESSION_CODES = new Set(['ROOM_NOT_FOUND', 'PLAYER_NOT_FOUND', 'PLAYER_ABANDONED', 'INVALID_DATA']);
let resumeGeneration = 0;

/**
 * Запрос с ACK. Пока сервер и клиент обновляются независимо, принимаем также
 * старый ответ-событие на этом сокете. Подписки живут только в рамках запроса.
 */
async function requestRoomResume(
  socket: GameSocket,
  session: NonNullable<ReturnType<typeof loadConnectionInfo>>,
): Promise<ResumeAck> {
  let resolveLegacy!: (result: ResumeAck) => void;
  const legacy = new Promise<ResumeAck>(resolve => { resolveLegacy = resolve; });
  const onSuccess = ({ snapshot }: { snapshot: RoomSnapshot }) => {
    if (snapshot.roomId === session.roomId && snapshot.yourPlayerId === session.playerId) {
      resolveLegacy({ ok: true, snapshot });
    }
  };
  const onFailure = (failure: { code: string } | { reason: string }) =>
    resolveLegacy({ ok: false, code: 'code' in failure ? failure.code : 'INTERNAL_ERROR' });
  socket.on('lobby:reconnect-success', onSuccess);
  socket.on('lobby:reconnect-failed', onFailure);
  try {
    return await Promise.race([
      socket.timeout(RESUME_ACK_TIMEOUT_MS).emitWithAck('lobby:reconnect', session),
      legacy,
    ]);
  } finally {
    socket.off('lobby:reconnect-success', onSuccess);
    socket.off('lobby:reconnect-failed', onFailure);
  }
}

/**
 * 🌟 Проверка связи перед отправкой.
 * socket.io буферизует emit() при обрыве и доставляет позже — игрок нажал
 * «Создать комнату» без сети, а комната появилась бы через минуту после
 * реконнекта. Лучше сразу честно сказать «нет связи».
 */
function ensureConnected(socket: GameSocket): boolean {
  if (socket.connected) return true;
  toast.error('connection.noServer', { dedupeKey: 'no-connection' });
  return false;
}

export type LobbyScreen = 'modeSelect' | 'localLobby' | 'networkLobby' | 'geometrySandbox';

export interface NetworkSlice {
  lobbyScreen: LobbyScreen;
  setLobbyScreen: (screen: LobbyScreen) => void;

  isConnected: boolean;
  isReconnecting: boolean;
  isReconnectingToRoom: boolean;
  connectionError: string | null;

  roomId: string | null;
  serverVersion: (TurnIdentity & { revision: number }) | null;
  playerId: string | null;
  /** 🔐 Секрет сессии (приходит только в нашем снапшоте); нужен для lobby:reconnect */
  sessionToken: string | null;
  roomSettings: RoomSettings | null;
  networkLobbyPlayers: LobbyPlayer[];
  isHost: boolean;

  /** Список публичных комнат (null — ещё не загружен) */
  roomList: RoomInfo[] | null;
  /** Открыт ли браузер комнат (нужно, чтобы переподписаться после реконнекта) */
  isBrowsingRooms: boolean;

  connectToServer: () => void;
  disconnectFromServer: () => void;
  resumeSession: (roomId: string) => Promise<void>;

  createRoom: (playerName: string, settings: RoomSettings, preferredColor?: string) => void;
  joinRoom: (roomId: string, playerName: string, preferredColor?: string) => void;
  leaveRoom: () => void;
  setReady: (ready: boolean) => void;
  setRoomGameConfig: (config: GameConfig) => void;
  kickPlayer: (playerId: string) => void;
  startNetworkGame: () => void;

  startRoomBrowsing: () => void;
  stopRoomBrowsing: () => void;
  refreshRoomList: () => void;

  sendCommitMove: (
    tile: { x: number; y: number; rotation: 0 | 90 | 180 | 270 },
    action: MoveCommand['action']
  ) => void;

  _setConnected: (connected: boolean) => void;
  _setReconnecting: (reconnecting: boolean) => void;
  _setConnectionError: (error: string | null) => void;
  _setRoomInfo: (roomId: string, playerId: string) => void;
  _setLobbyPlayers: (players: LobbyPlayer[]) => void;
  _setRoomSettings: (settings: RoomSettings) => void;
  _setHost: (isHost: boolean) => void;
  _setRoomList: (rooms: RoomInfo[]) => void;
  _saveConnectionInfo: (playerId: string, roomId: string, sessionToken: string) => void;
}

export const createNetworkSlice: StateCreator<GameStore, [], [], NetworkSlice> = (set, get) => ({
  lobbyScreen: 'modeSelect',
  isConnected: false,
  isReconnecting: false,
  isReconnectingToRoom: false,
  connectionError: null,
  roomId: null,
  serverVersion: null,
  playerId: null,
  sessionToken: null,
  roomSettings: null,
  networkLobbyPlayers: [],
  isHost: false,
  roomList: null,
  isBrowsingRooms: false,

  setLobbyScreen: (screen) => {
    if (screen !== 'networkLobby' && !get().roomId) toast.dismissKey(CONNECTION_TOAST);
    set({ lobbyScreen: screen });
  },

  // 🔌 ПОДКЛЮЧЕНИЕ

  connectToServer: () => {
    const socket = getSocket();

    // 🌟 КЛЮЧЕВОЕ: регистрируем обработчики ПЕРЕД socket.connect()
    // Это гарантирует, что событие 'connect' будет поймано
    registerStateSync(socket);

    if (!socket.connected) {
      socket.connect();
    }
  },

  disconnectFromServer: () => {
    resumeGeneration++;
    destroySocket();
    unregisterStateSync();
    set({
      isConnected: false,
      isReconnecting: false,
      isReconnectingToRoom: false,
      activeGame: null,
      roomId: null,
      serverVersion: null,
      playerId: null,
      sessionToken: null,
      roomSettings: null,
      networkLobbyPlayers: [],
      isHost: false,
      roomList: null,
      isBrowsingRooms: false,
      lobbyScreen: 'modeSelect',
    });
  },

  /**
   * Единый вход из меню, автопереподключения и push-уведомления.
   * При неопределённом результате отсоединяем сокет, но не покидаем партию:
   * сервер мог уже принять запрос. Сохранённый токен позволяет повторить возврат.
   */
  resumeSession: async (roomId) => {
    const state = get();
    if (state.isReconnectingToRoom) return;
    if (state.roomId ? state.roomId !== roomId : state.phase !== 'lobby' || state.lobbyScreen !== 'modeSelect') return;
    const socket = getSocket();
    if (!state.isConnected || !socket.connected) {
      set({ reconnectError: 'connection.noServer' });
      return;
    }

    const saved = state.roomId && state.playerId && state.sessionToken
      ? { roomId: state.roomId, playerId: state.playerId, sessionToken: state.sessionToken }
      : loadConnectionInfo();
    const generation = ++resumeGeneration;
    const connectionId = socket.id;
    set({ isReconnectingToRoom: true, reconnectError: null });
    const isCurrent = () => resumeGeneration === generation && get().isReconnectingToRoom &&
      socket.connected && socket.id === connectionId;

    const fail = (message: string, invalidSession = false) => {
      if (!isCurrent()) return;
      const wasInRoom = get().roomId !== null;
      // Другая вкладка могла уже получить новый токен. Не удаляем чужую
      // или обновлённую запись из-за отказа на прежние данные.
      const persisted = loadConnectionInfo();
      if (invalidSession && saved && persisted?.roomId === saved.roomId &&
          persisted.playerId === saved.playerId && persisted.sessionToken === saved.sessionToken) {
        clearConnectionInfo();
      }

      // Не отправляем lobby:leave-room: это необратимый выход из партии.
      // Новый connect проверит доступность сохранённой сессии заново.
      socket.disconnect();
      set({
        roomId: null, playerId: null, sessionToken: null, serverVersion: null,
        roomSettings: null, networkLobbyPlayers: [], isHost: false,
        isReconnectingToRoom: false, activeGame: null, reconnectError: message,
      });
      if (wasInRoom) get().exitToLobby();
      toast.error(message, { dedupeKey: CONNECTION_TOAST, duration: 8000 });
      socket.connect();
    };

    if (!saved || saved.roomId !== roomId) {
      fail('errors.sessionMissing');
      return;
    }

    try {
      const result = await requestRoomResume(socket, saved);
      if (!isCurrent()) return;
      if (!result.ok) {
        fail(protocolErrorKey(result.code), INVALID_SESSION_CODES.has(result.code));
        return;
      }
      const { snapshot } = result;
      if (snapshot.roomId !== roomId || snapshot.yourPlayerId !== saved.playerId) {
        fail('errors.resumeRoom');
        return;
      }
      if (!applySnapshot(snapshot)) return;
      logger.info('network', 'network-game-resumed', 'Сетевая партия восстановлена');
      toast.success(snapshot.gameState ? 'notice.backInGame' : 'notice.backInRoom', { dedupeKey: CONNECTION_TOAST });
    } catch (error) {
      if (!isCurrent()) return;
      logger.warn('network', 'room-resume-failed', 'Не удалось восстановиться', { error });
      fail('errors.resumeTimeout');
    }
  },

  // 🏠 ЛОББИ

  createRoom: (playerName, settings, preferredColor) => {
    const socket = getSocket();
    if (!ensureConnected(socket)) return;
    socket.emit('lobby:create-room', { playerName, settings, preferredColor });
  },

  joinRoom: (roomId, playerName, preferredColor) => {
    const socket = getSocket();
    if (!ensureConnected(socket)) return;
    socket.emit('lobby:join-room', { roomId, playerName, preferredColor });
  },

  leaveRoom: () => {
    resumeGeneration++;
    const socket = getSocket();
    // Без связи выход всё равно выполняем локально (сервер сам пометит отключение)
    if (socket.connected) socket.emit('lobby:leave-room');
    // Очищаем данные комнаты при выходе
    clearConnectionInfo();
    toast.dismissKey(CONNECTION_TOAST);

    set({
      roomId: null,
      serverVersion: null,
      playerId: null,
      sessionToken: null,
      roomSettings: null,
      networkLobbyPlayers: [],
      isHost: false,
      isReconnectingToRoom: false,
      activeGame: null,
      reconnectError: null,
      lobbyScreen: 'modeSelect',
    });
  },

  setReady: (ready) => {
    const socket = getSocket();
    if (!ensureConnected(socket)) return;
    socket.emit('lobby:set-ready', ready);
  },

  setRoomGameConfig: config => {
    const state = get();
    if (!state.isHost || !state.roomId || state.phase !== 'lobby') return;
    const socket = getSocket();
    if (ensureConnected(socket)) socket.emit('lobby:set-game-config', config);
  },

  kickPlayer: (playerId) => {
    const socket = getSocket();
    if (!ensureConnected(socket)) return;
    socket.emit('lobby:kick-player', { playerId });
  },

  startNetworkGame: () => {
    const socket = getSocket();
    if (!ensureConnected(socket)) return;
    socket.emit('lobby:start-game');
  },

  // 🔎 БРАУЗЕР КОМНАТ

  startRoomBrowsing: () => {
    set({ isBrowsingRooms: true });
    const socket = getSocket();
    // Если связи нет — подписка уйдёт из обработчика connect (см. connectionHandlers)
    if (socket.connected) socket.emit('lobby:subscribe-rooms');
  },

  stopRoomBrowsing: () => {
    // Список сбрасываем, чтобы при повторном открытии не мелькали устаревшие данные
    set({ isBrowsingRooms: false, roomList: null });
    const socket = getSocket();
    if (socket.connected) socket.emit('lobby:unsubscribe-rooms');
  },

  refreshRoomList: () => {
    const socket = getSocket();
    if (!ensureConnected(socket)) return;
    socket.emit('lobby:list-rooms');
  },

  // 🎮 ИГРОВЫЕ ДЕЙСТВИЯ (отправка на сервер)

  sendCommitMove: (
    tile: { x: number; y: number; rotation: 0 | 90 | 180 | 270 },
    action: MoveCommand['action']
  ) => {
    const socket = getSocket();
    // 🌟 Не буферизуем ход: после реконнекта сервер пришлёт снапшот,
    // и клиент вернётся в фазу размещения тайла (сервер этот ход так и не получил)
    if (!ensureConnected(socket)) return;
    const { roomId, serverVersion } = get();
    if (!roomId || !serverVersion) return;
    const { gameId, turnId } = serverVersion;
    // Идентификатор создаётся один раз. При потере ACK повторяем только ту же команду.
    const command: MoveCommand = { tile, action, gameId, turnId, commandId: generateGameSeed() };
    const isSameGame = () => get().roomId === roomId && get().serverVersion?.gameId === gameId;
    const send = () => socket.timeout(COMMIT_ACK_TIMEOUT_MS).emitWithAck('game:commit-move', command);

    // Повтор возможен только для неизменившейся ревизии и той же команды.
    void send().catch(error => {
      if (!socket.connected || !isSameGame() || get().serverVersion?.revision !== serverVersion.revision) throw error;
      return send();
    })
      .then((result) => {
        if (!isSameGame()) return;
        if (result.ok) {
          if ((get().serverVersion?.revision ?? -1) < result.revision) socket.emit('game:request-sync');
        } else {
          if (get().roomId === roomId && MOVE_REJECTION_CODES.has(result.code)) audioManager.playSfx('invalid');
          logger.warn('network', 'move-rejected', 'Сервер отклонил ход');
          toast.error(protocolErrorKey(result.code), { dedupeKey: `error:${result.code}` });

          // Обычные отказы сервер сопровождает ресинком сам. Но при лимите запросов или
          // внутренней ошибке он состояние не присылает — запрашиваем сами, чтобы не зависнуть.
          if (result.code === 'RATE_LIMITED' || result.code === 'INTERNAL_ERROR') {
            window.setTimeout(() => {
              if (socket.connected && isSameGame()) socket.emit('game:request-sync');
            }, 1500);
          }
        }
      })
      .catch(() => {
        if (!isSameGame() || !socket.connected || get().serverVersion?.revision !== serverVersion.revision) return;
        // Ответа нет: ход мог дойти, а мог нет — просим сервер прислать актуальное состояние.
        logger.warn('network', 'move-ack-timeout', 'Нет ack на commit-move — запрашиваем синхронизацию');
        toast.error('errors.moveTimeout', { dedupeKey: 'commit-timeout' });
        socket.emit('game:request-sync');
      });
  },

  // 🔧 ВНУТРЕННИЕ МЕТОДЫ (для stateSync)

  _setConnected: (connected) => {
    if (connected) {
      set({ isConnected: true });
      return;
    }
    // Ответ с прежнего подключения уже не может изменить состояние нового.
    resumeGeneration++;
    const interruptedMenuRestore = get().isReconnectingToRoom && !get().roomId;
    set({
      isConnected: false, isReconnectingToRoom: false, activeGame: null,
      ...(interruptedMenuRestore ? { reconnectError: 'connection.noServer' } : {}),
    });
  },
  _setReconnecting: (reconnecting) => set({ isReconnecting: reconnecting }),
  _setConnectionError: (error) => set({ connectionError: error }),
  _setRoomInfo: (roomId, playerId) => {
    // В localStorage пишет _saveConnectionInfo — после получения снапшота с токеном
    set(state => ({ roomId, playerId, activeGame: null, serverVersion: state.roomId === roomId ? state.serverVersion : null }));
  },
  _setLobbyPlayers: (players) => set({ networkLobbyPlayers: players }),
  _setRoomSettings: (settings) => set({
    roomSettings: settings,
    showRegions: settings.gameConfig.showRegions ?? true,
  }),
  _setHost: (isHost) => set({ isHost }),
  _setRoomList: (rooms) => set({ roomList: rooms }),
  _saveConnectionInfo: (playerId, roomId, sessionToken) => {
    // Токен держим и в store (авто-reconnect после обрыва), и в localStorage (после перезагрузки)
    set({ sessionToken });
    if (sessionToken) {
      saveConnectionInfo(playerId, roomId, sessionToken);
    }
  },
});
