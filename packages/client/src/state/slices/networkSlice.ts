// packages/client/src/state/slices/networkSlice.ts
// Состояние подключения и комнаты, отправка игровых намерений и обработка подтверждений.

import type { StateCreator } from 'zustand';
import type {
  RoomSettings,
  LobbyPlayer,
  RoomInfo,
  MoveCommand,
  TurnIdentity,
} from '@fiefdom/shared/protocol/events';
import { getSocket, destroySocket, type GameSocket } from '@/network/socket';
import { toast } from '@/state/useToastStore';
import { generateGameSeed } from '@fiefdom/shared/prng/seedRandom';
import { getErrorMessage } from '@fiefdom/shared/protocol/errors';
import type { GameStore } from '../useGameStore';
import { registerStateSync, unregisterStateSync } from '@/network/stateSync';
import {
  saveConnectionInfo,
  clearConnectionInfo,
  savePlayerName,
  loadPlayerName,
} from '@/network/persistence';
import { netLog } from '@/network/netLog';
import { audioManager } from '@/audio/audioManager';

const MOVE_REJECTION_CODES = new Set([
  'INVALID_ACTION', 'INVALID_DATA', 'GAME_NOT_STARTED', 'NOT_YOUR_TURN', 'NO_TILE_DRAWN',
  'CELL_OCCUPIED', 'INVALID_PLACEMENT', 'NO_MEEPLES', 'FEATURE_NOT_FOUND', 'FEATURE_OCCUPIED',
]);



/** Сколько ждём подтверждения хода от сервера */
const COMMIT_ACK_TIMEOUT_MS = 8000;

/**
 * 🌟 Проверка связи перед отправкой.
 * socket.io буферизует emit() при обрыве и доставляет позже — игрок нажал
 * «Создать комнату» без сети, а комната появилась бы через минуту после
 * реконнекта. Лучше сразу честно сказать «нет связи».
 */
function ensureConnected(socket: GameSocket): boolean {
  if (socket.connected) return true;
  toast.error('Нет подключения к серверу', { dedupeKey: 'no-connection' });
  return false;
}

export type LobbyScreen = 'modeSelect' | 'localLobby' | 'networkLobby' | 'geometrySandbox';

export interface NetworkSlice {
  // === Состояние лобби ===
  lobbyScreen: LobbyScreen;
  setLobbyScreen: (screen: LobbyScreen) => void;

  // === Состояние подключения ===
  isConnected: boolean;
  isReconnecting: boolean;
  isReconnectingToRoom: boolean;
  connectionError: string | null;

  // === Состояние комнаты ===
  roomId: string | null;
  serverVersion: (TurnIdentity & { revision: number }) | null;
  playerId: string | null;
  /** 🔐 Секрет сессии (приходит только в нашем снапшоте); нужен для lobby:reconnect */
  sessionToken: string | null;
  roomSettings: RoomSettings | null;
  networkLobbyPlayers: LobbyPlayer[];
  isHost: boolean;

  // === Браузер комнат ===
  /** Список публичных комнат (null — ещё не загружен) */
  roomList: RoomInfo[] | null;
  /** Открыт ли браузер комнат (нужно, чтобы переподписаться после реконнекта) */
  isBrowsingRooms: boolean;

  // === Действия: подключение ===
  connectToServer: () => void;
  disconnectFromServer: () => void;

  // === Действия: лобби ===
  createRoom: (playerName: string, settings: RoomSettings, preferredColor?: string) => void;
  joinRoom: (roomId: string, playerName: string, preferredColor?: string) => void;
  leaveRoom: () => void;
  setReady: (ready: boolean) => void;
  kickPlayer: (playerId: string) => void;
  startNetworkGame: () => void;
  /** «Я на месте»: фоновый сигнал активности в свой ход (см. useActivityReporter) */
  sendActivity: () => void;

  // === Действия: браузер комнат ===
  startRoomBrowsing: () => void;
  stopRoomBrowsing: () => void;
  refreshRoomList: () => void;

  // === Действия: игра (отправка намерений на сервер) ===
  sendCommitMove: (
    tile: { x: number; y: number; rotation: 0 | 90 | 180 | 270 },
    meeple: MoveCommand['meeple']
  ) => void;

  // === Внутренние методы (вызываются из stateSync) ===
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
  // === Начальное состояние ===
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
    netLog(`🎮 [Network] Экран лобби: ${screen}`);
    set({ lobbyScreen: screen });
  },

  // ============================================
  // 🔌 ПОДКЛЮЧЕНИЕ
  // ============================================

  connectToServer: () => {
    netLog(`🔌 [Network] Подключение к серверу...`);
    const socket = getSocket();

    // 🌟 КЛЮЧЕВОЕ: регистрируем обработчики ПЕРЕД socket.connect()
    // Это гарантирует, что событие 'connect' будет поймано
    registerStateSync(socket);

    if (!socket.connected) {
      socket.connect();
    }
  },

  disconnectFromServer: () => {
    netLog(`🔌 [Network] Отключение от сервера`);
    destroySocket();
    unregisterStateSync();
    set({
      isConnected: false,
      isReconnecting: false,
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

  // ============================================
  // 🏠 ЛОББИ
  // ============================================

  createRoom: (playerName, settings, preferredColor) => {
    const socket = getSocket();
    if (!ensureConnected(socket)) return;
    netLog(`🏠 [Network] Создание комнаты: ${playerName} (цвет: ${preferredColor})`, settings);
    savePlayerName(playerName);
    socket.emit('lobby:create-room', { playerName, settings, preferredColor });
  },

  joinRoom: (roomId, playerName, preferredColor) => {
    const socket = getSocket();
    if (!ensureConnected(socket)) return;
    netLog(`🚪 [Network] Присоединение к комнате ${roomId}: ${playerName} (цвет: ${preferredColor})`);
    savePlayerName(playerName);
    socket.emit('lobby:join-room', { roomId, playerName, preferredColor });
  },

  leaveRoom: () => {
    const socket = getSocket();
    netLog(`👋 [Network] Выход из комнаты`);
    // Без связи выход всё равно выполняем локально (сервер сам пометит отключение)
    if (socket.connected) socket.emit('lobby:leave-room');
    // Очищаем данные комнаты при выходе
    clearConnectionInfo();

    set({
      roomId: null,
      serverVersion: null,
      playerId: null,
      sessionToken: null,
      roomSettings: null,
      networkLobbyPlayers: [],
      isHost: false,
      isReconnectingToRoom: false,  // 🌟 Сбрасываем флаг
      lobbyScreen: 'modeSelect',
    });
  },

  setReady: (ready) => {
    const socket = getSocket();
    if (!ensureConnected(socket)) return;
    netLog(`✅ [Network] Готовность: ${ready}`);
    socket.emit('lobby:set-ready', ready);
  },

  kickPlayer: (playerId) => {
    const socket = getSocket();
    if (!ensureConnected(socket)) return;
    netLog(`👢 [Network] Кик игрока: ${playerId}`);
    socket.emit('lobby:kick-player', { playerId });
  },

  startNetworkGame: () => {
    const socket = getSocket();
    if (!ensureConnected(socket)) return;
    netLog(`🚀 [Network] Запрос старта игры`);
    socket.emit('lobby:start-game');
  },

  // Фоновый сигнал: без связи или без комнаты молча ничего не делаем (никаких toast-ов)
  sendActivity: () => {
    const socket = getSocket();
    if (socket.connected && get().roomId !== null) socket.emit('game:activity');
  },

  // ============================================
  // 🔎 БРАУЗЕР КОМНАТ
  // ============================================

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

  // ============================================
  // 🎮 ИГРОВЫЕ ДЕЙСТВИЯ (отправка на сервер)
  // ============================================

  sendCommitMove: (
    tile: { x: number; y: number; rotation: 0 | 90 | 180 | 270 },
    meeple: MoveCommand['meeple']
  ) => {
    const socket = getSocket();
    // 🌟 Не буферизуем ход: после реконнекта сервер пришлёт снапшот,
    // и клиент вернётся в фазу размещения тайла (сервер этот ход так и не получил)
    if (!ensureConnected(socket)) return;
    netLog(`📤 [Network] commit-move → тайл (${tile.x}, ${tile.y}), мипл: ${meeple ? 'да' : 'нет'}`);
    const { roomId, serverVersion } = get();
    if (!roomId || !serverVersion) return;
    const { gameId, turnId } = serverVersion;
    // Идентификатор создаётся один раз. При потере ACK повторяем только ту же команду.
    const command: MoveCommand = { tile, meeple, gameId, turnId, commandId: generateGameSeed() };
    const isSameGame = () => get().roomId === roomId && get().serverVersion?.gameId === gameId;
    const send = () => socket.timeout(COMMIT_ACK_TIMEOUT_MS).emitWithAck('game:commit-move', command);

    // 🌟 Ход подтверждается ack-ом сервера. Раньше клиент ставил фазу endTurn
    // и просто ждал state-update: при отказе или потере ответа он «зависал».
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
          console.warn(`🚫 [Network] Ход отклонён: [${result.code}] ${result.message}`);
          toast.error(result.message || getErrorMessage(result.code), { dedupeKey: `error:${result.code}` });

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
        console.warn('⚠️ [Network] Нет ack на commit-move — запрашиваем синхронизацию');
        toast.error('Сервер не ответил на ход. Синхронизируем состояние…', { dedupeKey: 'commit-timeout' });
        socket.emit('game:request-sync');
      });
  },

  // ============================================
  // 🔧 ВНУТРЕННИЕ МЕТОДЫ (для stateSync)
  // ============================================

  _setConnected: (connected) => set({ isConnected: connected }),
  _setReconnecting: (reconnecting) => set({ isReconnecting: reconnecting }),
  _setConnectionError: (error) => set({ connectionError: error }),
  _setRoomInfo: (roomId, playerId) => {
    netLog(`📥 [Network] _setRoomInfo: room=${roomId}, player=${playerId}`);
    // В localStorage пишет _saveConnectionInfo — после получения снапшота с токеном
    set(state => ({ roomId, playerId, serverVersion: state.roomId === roomId ? state.serverVersion : null }));
  },
  _setLobbyPlayers: (players) => set({ networkLobbyPlayers: players }),
  _setRoomSettings: (settings) => set({ roomSettings: settings }),
  _setHost: (isHost) => set({ isHost }),
  _setRoomList: (rooms) => set({ roomList: rooms }),
  _saveConnectionInfo: (playerId, roomId, sessionToken) => {
    // Токен держим и в store (авто-reconnect после обрыва), и в localStorage (после перезагрузки)
    set({ sessionToken });
    const playerName = loadPlayerName();
    if (playerName && sessionToken) {
      saveConnectionInfo(playerId, roomId, playerName, sessionToken);
    }
  },
});
