// 🌟 Состояние UI: имя, цвет, активная игра, навигация.

import { i18n } from '@/i18n';
import type { StateCreator } from 'zustand';
import type { GameStore } from '../useGameStore';
import { loadPlayerName, loadPlayerColor, savePlayerName, savePlayerColor, loadLocalTimeControl, saveLocalTimeControl } from '@/network/persistence';
import type { TimeControl } from '@fiefdom/shared/game/fischerClock';

const MAX_NAME_LENGTH = 20;

/**
 * Валидация имени: пустое или слишком длинное → "Игрок"
 */
function validatePlayerName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_NAME_LENGTH) {
    return i18n.t('game.player');
  }
  return trimmed;
}

export interface ActiveGame {
  roomId: string;
  playerName: string;
  playerColor: string;
  isHost: boolean;
  gameStarted: boolean;
  playerCount: number;
}

/**
 * Снимок шахматных часов. Банки хранятся «как были на момент receivedAt»;
 * у игрока с идущими часами интерфейс сам досчитывает остаток по времени клиента
 * (не зависит от синхронности часов клиента и сервера и не требует обновлений store каждую секунду).
 */
export interface ClockSnapshot {
  banksMs: Record<string, number>;
  /** Чьи часы идут; null — остановлены */
  activePlayerId: string | null;
  /** Date.now() клиента в момент получения/создания снимка */
  receivedAt: number;
}

export interface TileInspection {
  gameId: string;
  tileKey: string;
}

export function canInspectTile(state: GameStore, target: TileInspection): boolean {
  return state.isConnected && !state.isReconnecting && !state.isReconnectingToRoom &&
    state.phase !== 'lobby' && state.phase !== 'gameOver' &&
    state.serverVersion?.gameId === target.gameId && state.board.has(target.tileKey);
}

export interface UISlice {
  tileInspection: TileInspection | null;
  inspectTile: (target: TileInspection) => boolean;

  playerName: string;
  playerColor: string;
  setPlayerName: (name: string) => void;
  setPlayerColor: (color: string) => void;

  activeGame: ActiveGame | null;
  setActiveGame: (game: ActiveGame | null) => void;

  reconnectError: string | null;
  setReconnectError: (error: string | null) => void;

  serverPing: number | null;
  setServerPing: (ping: number | null) => void;

  // Часы онлайн приходят с сервера; в локальной игре их считает useLocalClock.
  clockSnapshot: ClockSnapshot | null;
  setClockSnapshot: (snapshot: ClockSnapshot | null) => void;

  /** Настройка таймера для ЛОКАЛЬНЫХ игр (лобби): null — выключен. Запоминается между сеансами */
  localTimeControl: TimeControl | null;
  setLocalTimeControl: (timeControl: TimeControl | null) => void;
  /** Контроль времени идущей локальной игры (фиксируется на старте), null — без таймера */
  gameTimeControl: TimeControl | null;

  /** ⏰ Игроки, у которых закончилось время: зрители, в очереди ходов пропускаются */
  timedOutPlayerIds: string[];
  markPlayerTimedOut: (playerId: string) => void;

  gameStartTime: number | null;
  setGameStartTime: (time: number | null) => void;

  gameEndTime: number | null;
  setGameEndTime: (time: number | null) => void;

  showRegions: boolean;
  showDeadCells: boolean;
  enabledDeckView: boolean;
  toggleDeadCells: () => void;
  toggleDeckView: () => void;

}

export const createUISlice: StateCreator<GameStore, [], [], UISlice> = (set, get) => ({
  tileInspection: null,
  inspectTile: (target) => {
    if (!canInspectTile(get(), target)) return false;
    const tileInspection = { ...target };
    set({ tileInspection });
    window.setTimeout(() => {
      if (get().tileInspection === tileInspection) set({ tileInspection: null });
    }, 2400);
    return true;
  },
  // Начальное состояние
  playerName: loadPlayerName() || i18n.t('game.player'),
  playerColor: loadPlayerColor(),
  activeGame: null,
  reconnectError: null,
  serverPing: null,
  clockSnapshot: null,
  localTimeControl: loadLocalTimeControl(),
  gameTimeControl: null,
  timedOutPlayerIds: [],
  gameStartTime: null,
  gameEndTime: null,
  showRegions: true,
  showDeadCells: true,
  enabledDeckView: true,

  setPlayerName: (name) => {
    const validated = validatePlayerName(name);
    savePlayerName(validated);
    set({ playerName: validated });
  },

  setPlayerColor: (color) => {
    savePlayerColor(color);
    set({ playerColor: color });
  },

  setActiveGame: (game) => {
    set({ activeGame: game });
  },

  setReconnectError: (error) => {
    set({ reconnectError: error });
  },

  setServerPing: (ping) => {
    set({ serverPing: ping });
  },

  setClockSnapshot: (snapshot) => {
    set({ clockSnapshot: snapshot });
  },

  markPlayerTimedOut: (playerId) => {
    set((state) =>
      state.timedOutPlayerIds.includes(playerId)
        ? state
        : { timedOutPlayerIds: [...state.timedOutPlayerIds, playerId] }
    );
  },

  setLocalTimeControl: (timeControl) => {
    saveLocalTimeControl(timeControl);
    set({ localTimeControl: timeControl });
  },

  setGameStartTime: (time) => {
    set({ gameStartTime: time });
  },

  setGameEndTime: (time) => {
    set({ gameEndTime: time });
  },

  toggleDeadCells: () => {
    set((state) => ({ showDeadCells: !state.showDeadCells }));
  },
  toggleDeckView: () => {
    set((state) => ({ enabledDeckView: !state.enabledDeckView }));
  },
});
