/** Текущий формат локальных сохранений и работа с localStorage. */
// Инкапсулирует сериализацию/десериализацию состояния
// и работу с localStorage по ключам.

import { logger } from '@/utils/logger';
import type { PlacedTile, TileInstance, Player, PlayerProfile } from '@fiefdom/shared/game/types';
import type { ExpansionRef, ResolvedGameContent } from '@fiefdom/shared/content/types';
import { restoreGameContent } from '@fiefdom/shared/content/resolveGameContent';
import { toast } from '@/state/useToastStore';
import type { RegionManager } from '@fiefdom/shared/game/regionManager';
import { deserializePlayer, restoreBoardState, serializePlayer, type SerializedPlayer, type SerializedRegionManager } from '@fiefdom/shared/serialization/serialization';
import type { GamePhase, LastPlacedTile } from '@/state/types';
import type { TimeControl } from '@fiefdom/shared/game/fischerClock';

// 🔑 КЛЮЧИ СОХРАНЕНИЙ
export const SAVE_KEYS = {
    /** Дебаг-сохранение (ручное, через DebugPanel) */
    DEBUG: 'Fiefdom_debug_save',
    /** Автосохранение для игроков (конец каждого хода) */
    LOCAL: 'Fiefdom_local_save',
} as const;

export type SaveKey = typeof SAVE_KEYS[keyof typeof SAVE_KEYS];
const SAVE_VERSION = 4;

// 🕐 ЧАСЫ В СОХРАНЕНИИ
/** Состояние шахматных часов локальной партии на момент сохранения. */
export interface SavedClockState {
    /** Контроль времени партии; null — партия без таймера */
    timeControl: TimeControl | null;
    /** Банки игроков (мс) на момент сохранения; null — часы ещё не запускались */
    banksMs: Record<string, number> | null;
    /** Игроки, у которых закончилось время (зрители) */
    timedOutPlayerIds: string[];
}

// 📦 СТРУКТУРА СОХРАНЕНИЯ
export interface SerializedLocalGame {
    saveVersion: typeof SAVE_VERSION;
    expansions: readonly ExpansionRef[];
    // Игровое состояние
    board: Record<string, PlacedTile>;
    regionManager: SerializedRegionManager;
    players: SerializedPlayer[];
    deck: TileInstance[];
    currentTurn: number;
    phase: GamePhase;
    drawnTile: TileInstance | null;
    totalTiles: number;
    lastPlacedTiles: Record<string, LastPlacedTile>;
    // Настройки сессии
    showRegions: boolean;
    showDeadCells: boolean;
    enabledDeckView: boolean;
    // Время игры
    gameStartTime: number | null;
    // Лобби (для восстановления)
    lobbyPlayers: PlayerProfile[];
    // Часы (опционально: в старых сохранениях нет)
    clock?: SavedClockState;
    // Мета-данные
    savedAt: number;
}

// 📥 ДАННЫЕ ДЛЯ СЕРИАЛИЗАЦИИ
export interface GameStateForSave {
    content: ResolvedGameContent;
    board: Map<string, PlacedTile>;
    regionManager: RegionManager;
    players: Player[];
    deck: TileInstance[];
    currentTurn: number;
    phase: GamePhase;
    drawnTile: TileInstance | null;
    totalTiles: number;
    lastPlacedTiles: Map<string, LastPlacedTile>;
    showRegions: boolean;
    showDeadCells: boolean;
    enabledDeckView: boolean;
    gameStartTime: number | null;
    lobbyPlayers: PlayerProfile[];
    clock?: SavedClockState;
}

// 📤 ДАННЫЕ ПОСЛЕ ДЕСЕРИАЛИЗАЦИИ
export interface DeserializedGameState {
    content: ResolvedGameContent;
    board: Map<string, PlacedTile>;
    regionManager: RegionManager;
    players: Player[];
    deck: TileInstance[];
    currentTurn: number;
    phase: GamePhase;
    drawnTile: TileInstance | null;
    totalTiles: number;
    lastPlacedTiles: Map<string, LastPlacedTile>;
    showRegions: boolean;
    showDeadCells: boolean;
    enabledDeckView: boolean;
    gameStartTime: number | null;
    lobbyPlayers: PlayerProfile[];
    clock?: SavedClockState;
    savedAt: number;
}

// 🔧 СЕРИАЛИЗАЦИЯ

/**
 * 🌟 Сериализует состояние игры в объект для сохранения.
 */
export function serializeGameState(state: GameStateForSave): SerializedLocalGame {
    return {
        saveVersion: SAVE_VERSION,
        expansions: state.content.expansions,
        board: Object.fromEntries(state.board),
        regionManager: state.regionManager.serialize(),
        players: state.players.map(serializePlayer),
        deck: state.deck,
        currentTurn: state.currentTurn,
        phase: state.phase,
        drawnTile: state.drawnTile,
        totalTiles: state.totalTiles,
        lastPlacedTiles: Object.fromEntries(state.lastPlacedTiles),
        showRegions: state.showRegions,
        showDeadCells: state.showDeadCells,
        enabledDeckView: state.enabledDeckView,
        gameStartTime: state.gameStartTime,
        lobbyPlayers: state.lobbyPlayers,
        clock: state.clock,
        savedAt: Date.now(),
    };
}

// 🔧 ДЕСЕРИАЛИЗАЦИЯ

/**
 * 🌟 Десериализует объект из сохранения.
 * Возвращает данные в формате, готовом для применения к store.
 */
type SavedGameInput = Omit<SerializedLocalGame, 'saveVersion' | 'expansions'> & {
    saveVersion?: number;
    expansions?: unknown;
};

export function deserializeGameState(data: SavedGameInput): DeserializedGameState {
    if (data.saveVersion !== SAVE_VERSION) {
        throw new Error('Неизвестный формат сохранения');
    }
    if (typeof data.showRegions !== 'boolean') {
        throw new Error('Некорректная настройка подсветки полей');
    }

    const content = restoreGameContent(data.expansions);
    const { board, regionManager } = restoreBoardState(data, content);
    const phase: unknown = data.phase;
    if (phase !== 'placeTile' && phase !== 'startTurn' && phase !== 'endTurn' && phase !== 'gameOver') {
        throw new Error('Недопустимая фаза сохранённой партии');
    }

    return {
        content,
        board,
        regionManager,
        players: data.players.map(player => deserializePlayer(player, content.units, content.scoreCategories)),
        deck: data.deck,
        currentTurn: data.currentTurn,
        phase,
        drawnTile: data.drawnTile,
        totalTiles: data.totalTiles,
        lastPlacedTiles: new Map<string, LastPlacedTile>(
            Object.entries(data.lastPlacedTiles || {})
        ),
        showRegions: data.showRegions,
        showDeadCells: data.showDeadCells ?? true,
        enabledDeckView: data.enabledDeckView ?? true,
        gameStartTime: data.gameStartTime ?? null,
        lobbyPlayers: data.lobbyPlayers || [],
        clock: data.clock,
        savedAt: data.savedAt || 0,
    };
}

// 💾 СОХРАНЕНИЕ / ЗАГРУЗКА / УДАЛЕНИЕ

/**
 * 🌟 Сохраняет состояние игры по ключу.
 */
export function saveGameState(key: SaveKey, state: GameStateForSave): void {
    try {
        const serialized = serializeGameState(state);
        localStorage.setItem(key, JSON.stringify(serialized));
    } catch (e) {
        logger.error('storage', 'game-save-manager-error', 'Ошибка сохранения', { error: e });
    }
}

/**
 * 🌟 Загружает состояние игры по ключу.
 * Возвращает десериализованные данные или null.
 */
export function loadGameState(key: SaveKey): DeserializedGameState | null {
    try {
        const json = localStorage.getItem(key);
        if (!json) {
            logger.warn('storage', 'game-save-manager-warn-2', 'Нет сохранения');
            return null;
        }
        const data: SavedGameInput = JSON.parse(json);
        return deserializeGameState(data);
    } catch (e) {
        logger.error('storage', 'game-save-manager-error-3', 'Ошибка загрузки', { error: e });
        toast.error('errors.loadSave');
        return null;
    }
}

/**
 * 🌟 Удаляет сохранение по ключу.
 */
export function clearGameState(key: SaveKey): void {
    try {
        localStorage.removeItem(key);
    } catch (e) {
        logger.warn('storage', 'game-save-manager-warn-4', 'Ошибка удаления', { error: e });
    }
}

/**
 * 🌟 Возвращает мета-данные сохранения (без полной загрузки).
 * Полезно для отображения в кнопке "Продолжить".
 */
export function getSaveMeta(key: SaveKey): {
    playerCount: number;
    boardSize: number;
    deckRemaining: number;
    totalTiles: number;
    phase: string;
    savedAt: number;
    gameStartTime: number | null;
} | null {
    try {
        const json = localStorage.getItem(key);
        if (!json) return null;

        const data = JSON.parse(json);
        if (data.saveVersion !== SAVE_VERSION) return null;
        if (data.phase === 'gameOver' || data.phase === 'lobby') return null;

        const boardSize = Object.keys(data.board || {}).length;
        const totalTiles = data.totalTiles ?? 0;
        // Если drawnTile в руке — он уже "взят из колоды"
        const hasDrawnTile = data.drawnTile !== null && data.drawnTile !== undefined;
        const deckRemaining = Math.max(0, totalTiles - boardSize - (hasDrawnTile ? 1 : 0));

        return {
            playerCount: data.players?.length ?? 0,
            boardSize,
            deckRemaining,
            totalTiles,
            phase: data.phase ?? 'unknown',
            savedAt: data.savedAt ?? 0,
            gameStartTime: data.gameStartTime ?? null,
        };

    } catch {
        return null;
    }
}
