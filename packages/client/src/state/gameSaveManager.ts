// packages/client/src/state/gameSaveManager.ts
// 🌟 Универсальный менеджер сохранений игры.
// Инкапсулирует сериализацию/десериализацию состояния
// и работу с localStorage по ключам.

import { logger } from '@/utils/logger';
import type { PlacedTile, TileInstance, Player } from '@fiefdom/shared/game/types';
import type { ExpansionRef, ResolvedGameContent } from '@fiefdom/shared/content/types';
import { resolveGameContent, restoreGameContent } from '@fiefdom/shared/content/resolveGameContent';
import { toast } from '@/state/useToastStore';
import { checkRegionCompleteness, calculateMonasteryPoints } from '@fiefdom/shared/game/scoring';
import { RegionManager } from '@fiefdom/shared/game/regionManager';
import type { SerializedRegionManager } from '@fiefdom/shared/serialization/serialization';
import type { GamePhase, LastPlacedTile } from '@/state/types';
import type { TimeControl } from '@fiefdom/shared/game/fischerClock';

// ============================================
// 🔑 КЛЮЧИ СОХРАНЕНИЙ
// ============================================
export const SAVE_KEYS = {
    /** Дебаг-сохранение (ручное, через DebugPanel) */
    DEBUG: 'Fiefdom_debug_save',
    /** Автосохранение для игроков (конец каждого хода) */
    LOCAL: 'Fiefdom_local_save',
} as const;

export type SaveKey = typeof SAVE_KEYS[keyof typeof SAVE_KEYS];

// ============================================
// 🕐 ЧАСЫ В СОХРАНЕНИИ
// ============================================
/**
 * Состояние шахматных часов локальной партии. Поле опционально: сохранения, сделанные
 * до появления часов, его не содержат (партия продолжится со свежими банками).
 */
export interface SavedClockState {
    /** Контроль времени партии; null — партия без таймера */
    timeControl: TimeControl | null;
    /** Банки игроков (мс) на момент сохранения; null — часы ещё не запускались */
    banksMs: Record<string, number> | null;
    /** Игроки, у которых закончилось время (зрители) */
    timedOutPlayerIds: string[];
}

// ============================================
// 📦 СТРУКТУРА СОХРАНЕНИЯ
// ============================================
export interface SerializedLocalGame {
    saveVersion: 1;
    expansions: readonly ExpansionRef[];
    // Игровое состояние
    board: Record<string, PlacedTile>;
    regionManager: SerializedRegionManager;
    players: Player[];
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
    lobbyPlayers: Omit<Player, 'score' | 'meepleCount' | 'pointsByCategory'>[];
    // Часы (опционально: в старых сохранениях нет)
    clock?: SavedClockState;
    // Мета-данные
    savedAt: number;
}

// ============================================
// 📥 ДАННЫЕ ДЛЯ СЕРИАЛИЗАЦИИ
// ============================================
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
    lobbyPlayers: Omit<Player, 'score' | 'meepleCount' | 'pointsByCategory'>[];
    clock?: SavedClockState;
}

// ============================================
// 📤 ДАННЫЕ ПОСЛЕ ДЕСЕРИАЛИЗАЦИИ
// ============================================
export interface DeserializedGameState {
    content: ResolvedGameContent;
    board: Map<string, PlacedTile>;
    regionManager: SerializedRegionManager;  // Десериализуется в RegionManager на месте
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
    lobbyPlayers: Omit<Player, 'score' | 'meepleCount' | 'pointsByCategory'>[];
    clock?: SavedClockState;
    savedAt: number;
}

// ============================================
// 🔧 СЕРИАЛИЗАЦИЯ
// ============================================

/**
 * 🌟 Сериализует состояние игры в объект для сохранения.
 */
export function serializeGameState(state: GameStateForSave): SerializedLocalGame {
    return {
        saveVersion: 1,
        expansions: state.content.expansions,
        board: Object.fromEntries(state.board),
        regionManager: state.regionManager.serialize(),
        players: state.players,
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

// ============================================
// 🔧 ДЕСЕРИАЛИЗАЦИЯ
// ============================================

/**
 * 🌟 Десериализует объект из сохранения.
 * Возвращает данные в формате, готовом для применения к store.
 * RegionManager десериализуется отдельно (нужен импорт класса).
 */
/** Исторический формат хранил количество шаблона и мог не хранить зерно экземпляра. */
type LegacyTile = Omit<TileInstance, 'geometrySeed'> & { geometrySeed?: string; quantity?: number };
type SavedGameInput = Omit<SerializedLocalGame, 'saveVersion' | 'expansions' | 'deck' | 'drawnTile'> & {
    saveVersion?: number;
    expansions?: unknown;
    deck?: LegacyTile[];
    drawnTile?: LegacyTile | null;
};

export function deserializeGameState(data: SavedGameInput): Omit<DeserializedGameState, 'regionManager'> & { regionManagerData: SerializedRegionManager } {
    // Только сохранения до введения версий формата мигрируют к базовому набору.
    const legacy = data.saveVersion === undefined && !Object.prototype.hasOwnProperty.call(data, 'expansions');
    if (!legacy && data.saveVersion !== 1) throw new Error('Неизвестный формат сохранения');

    const content = legacy ? resolveGameContent({ expansions: [] }) : restoreGameContent(data.expansions);
    const definitions = new Map(content.tiles.map(tile => [tile.id, tile]));
    const restoreShields = (id: string, features: TileInstance['features']): TileInstance['features'] => {
        const definition = definitions.get(id);
        if (!definition) throw new Error(`Тайл «${id}» отсутствует в составе партии`);
        // Старые сохранения содержат только положение эмблемы. Игровое свойство
        // восстанавливаем из каталога, сохраняя исходные споты и поворот фич.
        const shieldIds = definition.features.filter(feature => feature.hasShield).map(feature => feature.id);
        if (!shieldIds.some(id => features.some(feature => feature.id === id && feature.hasShield === undefined))) {
            return features;
        }
        return features.map(feature => shieldIds.includes(feature.id) ? { ...feature, hasShield: true } : feature);
    };
    const restoreInstance = ({ id, features, geometrySeed }: LegacyTile): TileInstance => {
        const restoredFeatures = restoreShields(id, features);
        // До появления зерна геометрия использовала ID шаблона. Сохраняем этот результат.
        if (legacy && geometrySeed === undefined) return { id, features: restoredFeatures, geometrySeed: id };
        if (typeof geometrySeed !== 'string' || geometrySeed.length === 0) {
            throw new Error(`Тайл «${id}» содержит некорректное зерно геометрии`);
        }
        return { id, features: restoredFeatures, geometrySeed };
    };
    const board = new Map(Object.entries(data.board));
    for (const [key, tile] of board) {
        const features = restoreShields(tile.templateId, tile.features);
        if (features !== tile.features || tile.geometrySeed === undefined) {
            board.set(key, { ...tile, features, geometrySeed: tile.geometrySeed ?? tile.templateId });
        }
    }

    let regionManagerData = data.regionManager;
    if (Object.values(regionManagerData.metadata).some(meta => meta.isComplete && meta.isScored === undefined)) {
        const manager = RegionManager.deserialize(regionManagerData);
        for (const [key, historical] of Object.entries(regionManagerData.metadata)) {
            if (!historical.isComplete || historical.isScored !== undefined) continue;
            const meta = manager.getMetadata(key);
            if (!meta) continue;
            const tile = board.get(key.split(':')[0]);
            // Ранее финальный расчёт ставил флаг завершённости для открытых регионов.
            // Сохраняем их очки и владельцев, а завершённость уточняем по доске.
            meta.isComplete = meta.type === 'monastery'
                ? !!tile && calculateMonasteryPoints(board, tile.x, tile.y).isComplete
                : checkRegionCompleteness(board, manager, key, meta.type);
        }
        regionManagerData = manager.serialize();
    }

    return {
        content,
        board,
        regionManagerData,
        players: data.players,
        deck: (data.deck ?? []).map(restoreInstance),
        currentTurn: data.currentTurn,
        phase: data.phase as GamePhase,
        drawnTile: data.drawnTile ? restoreInstance(data.drawnTile) : null,
        totalTiles: data.totalTiles,
        lastPlacedTiles: new Map<string, LastPlacedTile>(
            Object.entries(data.lastPlacedTiles || {})
        ),
        showRegions: data.showRegions ?? true,
        showDeadCells: data.showDeadCells ?? true,
        enabledDeckView: data.enabledDeckView ?? true,
        gameStartTime: data.gameStartTime ?? null,
        lobbyPlayers: data.lobbyPlayers || [],
        clock: data.clock,
        savedAt: data.savedAt || 0,
    };
}

// ============================================
// 💾 СОХРАНЕНИЕ / ЗАГРУЗКА / УДАЛЕНИЕ
// ============================================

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
export function loadGameState(key: SaveKey): Omit<DeserializedGameState, 'regionManager'> & { regionManagerData: SerializedRegionManager } | null {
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
        toast.error(`Не удалось загрузить сохранение. ${e instanceof Error ? e.message : String(e)}`);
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
        if (data.phase === 'gameOver' || data.phase === 'lobby') return null;

        const boardSize = Object.keys(data.board || {}).length;
        const totalTiles = data.totalTiles ?? 0;
        // 🌟 НОВОЕ: считаем сколько осталось в колоде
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
