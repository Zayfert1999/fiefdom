// Локальный цикл партии, восстановление снимков и передача итогов слою показа.
// Зерно экземпляра переносится из руки на доску и сохраняется вместе с партией.
import { logger } from '@/utils/logger';
import type { StateCreator } from 'zustand';
import type { GameStore } from '../useGameStore';
import type { GamePhase, LastPlacedTile, CompletionAnimation, MoveSnapshot } from '../types';
import type { Player, PlayerProfile, PlacedTile, TileInstance, FeatureType } from '@fiefdom/shared/game/types';
import { getTilePorts, rotateFeatures } from '@fiefdom/shared/game/tileUtils';
import {
    SAVE_KEYS,
    saveGameState,
    loadGameState,
    clearGameState,
    type GameStateForSave,
    type SavedClockState,
} from '@/state/gameSaveManager';
import { RegionManager } from '@fiefdom/shared/game/regionManager';
import { drawPlayableTile } from '@fiefdom/shared/game/deck';
import { initializeGame } from '@fiefdom/shared/game/initializeGame';
import { generateGameSeed } from '@fiefdom/shared/prng/seedRandom';
import type { GameConfig } from '@fiefdom/shared/game/gameConfig';
import type { ResolvedGameContent } from '@fiefdom/shared/content/types';
import { finalizeRegions } from '@fiefdom/shared/game/applyRegions';
import { applyMove } from '@fiefdom/shared/game/applyMove';
import { getErrorMessage } from '@fiefdom/shared/protocol/errors';
import { toast } from '@/state/useToastStore';
import { normalizeTimeControl, type TimeControl } from '@fiefdom/shared/game/fischerClock';


export interface GameSlice {
    //Игра
    content: ResolvedGameContent | null;
    deck: TileInstance[];
    totalTiles: number;
    /** Сколько тайлов осталось в колоде (локально — deck.length, онлайн — приходит от сервера) */
    deckCount: number;
    board: Map<string, PlacedTile>;
    players: Player[];
    currentTurn: number;
    drawnTile: TileInstance | null;
    phase: GamePhase;
    localMoveAcceptedAt: number | null;
    regionManager: RegionManager;
    visibleFeatureTypes: FeatureType[];
    completionAnimations: CompletionAnimation[];
    lastPlacedTiles: Map<string, LastPlacedTile>;


    //Инициализация игры
    initGame: (players: readonly PlayerProfile[], config: GameConfig) => void;

    //Выдача тайла в начале хода
    drawTile: () => void;

    // Методы управления превью тайла 
    confirmPreview: () => void;
    confirmMeeple: () => void;

    // Вспомогательные функции
    finishEndTurn: () => void;
    /** 🕐 Локальная игра: банк времени игрока исчерпан — он больше не ходит (зритель) */
    expireLocalTurn: () => void;
    processEndGameInStore: (nextTurn: number) => void;

    // Авто-сохранение игры
    autoSaveLocalGame: () => void;
    loadLocalGame: () => boolean;
    clearLocalSave: () => void;

    // === Дебаг-сохранение (ручное) ===
    saveDebugGame: () => void;
    loadDebugGame: () => void;
}

/**
 * Индекс следующего игрока в очереди. Проигравшие по времени пропускаются.
 * Если активных игроков не осталось — возвращает следующий индекс как есть.
 */
function nextActiveTurn(players: Player[], current: number, timedOutIds: string[]): number {
    for (let step = 1; step <= players.length; step++) {
        const index = (current + step) % players.length;
        if (!timedOutIds.includes(players[index].id)) return index;
    }
    return (current + 1) % players.length;
}

/**
 * 🕐 Часы для сохранения: банки игроков на ТЕКУЩИЙ момент (у игрока с идущими часами
 * вычитается время, прошедшее с последнего снимка).
 */
function captureClock(state: GameStore): SavedClockState {
    const snapshot = state.clockSnapshot;
    let banksMs: Record<string, number> | null = null;
    if (snapshot) {
        const elapsed = Date.now() - snapshot.receivedAt;
        banksMs = {};
        for (const [id, bank] of Object.entries(snapshot.banksMs)) {
            banksMs[id] = Math.max(0, snapshot.activePlayerId === id ? bank - elapsed : bank);
        }
    }
    return {
        timeControl: state.gameTimeControl,
        banksMs,
        timedOutPlayerIds: state.timedOutPlayerIds,
    };
}

/**
 * 🕐 Состояние часов после загрузки сохранения.
 * Сохранение без часов (старое) — партия продолжается с текущей настройкой таймера и свежими банками.
 */
function restoreClock(saved: SavedClockState | undefined, fallback: TimeControl | null) {
    if (!saved) {
        return { gameTimeControl: fallback, clockSnapshot: null, timedOutPlayerIds: [] as string[] };
    }
    const timeControl = saved.timeControl ? normalizeTimeControl(saved.timeControl) : null;
    return {
        gameTimeControl: timeControl,
        clockSnapshot: timeControl && saved.banksMs
            ? { banksMs: saved.banksMs, activePlayerId: null, receivedAt: Date.now() }
            : null,
        timedOutPlayerIds: Array.isArray(saved.timedOutPlayerIds) ? saved.timedOutPlayerIds : [],
    };
}

// Последний сыгранный тайл может определиться только при неудачном доборе.
const unqueuedPlacements = new WeakMap<Map<string, PlacedTile>, { meeplePlaced: boolean; placementStartedAt: number }>();

export const createGameSlice: StateCreator<GameStore, [], [], GameSlice> = (set, get) => ({
    // Начальное состояние
    content: null,
    deck: [],
    totalTiles: 0,
    deckCount: 0,
    board: new Map(),
    players: [],
    currentTurn: 0,
    drawnTile: null,
    phase: 'lobby',
    localMoveAcceptedAt: null,
    regionManager: new RegionManager(),
    visibleFeatureTypes: ['field'],
    debugSelectedTile: null,
    completionAnimations: [],
    lastPlacedTiles: new Map(),


    // ============================================
    // 🎮 ИНИЦИАЛИЗАЦИЯ ИГРЫ
    // ============================================
    initGame: (newPlayers, config) => {
        const initial = initializeGame({
            config,
            players: newPlayers,
            seed: generateGameSeed(),
            deriveGeometrySeed: seed => seed,
        });

        get().resetScoreAnimations({
            ...initial,
            deckCount: initial.deck.length,
            phase: 'startTurn',
            debugSelectedTile: null,
            previewTile: null,
            previewRegionManager: null,
            moveSnapshot: null,
            lastPlacedTiles: new Map(),
        });
    },

    // ============================================
    // 🎴 ВЫДАЧА ТАЙЛА
    // ============================================
    drawTile: () => {
        const state = get();

        // Валидация фазы
        if (state.phase !== 'startTurn') {
            logger.warn('game', 'game-slice-warn', 'drawTile вызван не в фазе startTurn');
            return;
        }

        if (state.drawnTile !== null) {
            logger.warn('game', 'game-slice-warn-2', 'Тайл уже выдан');
            return;
        }

        // 🌟 ИСПОЛЬЗУЕМ ОБЩУЮ ФУНКЦИЮ ИЗ SHARED
        const { drawnTile, newDeck } = drawPlayableTile(state.deck, state.board);
        const placement = unqueuedPlacements.get(state.board);
        unqueuedPlacements.delete(state.board);

        if (!drawnTile) {
            // 🌟 Играбельных тайлов нет → конец игры С финальным подсчётом (как на сервере).
            // Раньше здесь сразу ставился gameOver, и миплы на доске не приносили очков.
            // Фаза endTurn блокирует доску и не даёт эффекту в App повторно вызвать drawTile.
            // Если ход оказался последним только при доборе, ждём остаток установки.
            state.publishWithPresentation(
                { deck: newDeck, deckCount: newDeck.length, phase: 'endTurn' },
                placement && { regions: [], ...placement },
            );
            get().processEndGameInStore(state.currentTurn);
            return;
        }

        set({ deck: newDeck, deckCount: newDeck.length, drawnTile, phase: 'placeTile' });

        // 🌟 НОВОЕ: автосохранение в начале хода (только локальная игра)
        if (state.roomId === null) {
            get().autoSaveLocalGame();
        }
    },

    // ============================================
    // ✅ НОВОЕ: ПОДТВЕРЖДЕНИЕ ПРИМЕРКИ
    // Применяет preview-тайл к доске
    // ============================================
    confirmPreview: () => {
        const state = get();

        // 🌟 НОВОЕ: валидация фазы
        if (state.phase !== 'placeTile') {
            logger.warn('game', 'game-slice-warn-3', 'confirmPreview вызван не в фазе placeTile');
            return;
        }

        if (!state.previewTile || !state.previewRegionManager) {
            logger.warn('game', 'game-slice-warn-4', 'Нет preview-тайла для подтверждения');
            return;
        }

        const { x, y, rotation, tile } = state.previewTile;

        // Сохраняем snapshot ПОЛНОСТЬЮ (включая preview)
        const snapshot: MoveSnapshot = {
            board: state.board,
            regionManager: state.regionManager,
            drawnTile: state.drawnTile!,
            deck: state.deck,
            players: state.players,

            previewTile: { ...state.previewTile },
            previewTileRegionManager: state.previewRegionManager,
        };

        const rotatedFeatures = rotateFeatures(tile.features, rotation);
        const newBoard = new Map(state.board);
        newBoard.set(`${x},${y}`, {
            templateId: tile.id,
            geometrySeed: tile.geometrySeed,
            x, y, rotation,
            features: rotatedFeatures,
            derivedPorts: getTilePorts({ ...tile, features: rotatedFeatures }),
        });


        set({
            board: newBoard,
            regionManager: state.previewRegionManager,
            previewRegionManager: null,
            previewTile: null,
            drawnTile: null,
            phase: 'placeMeeple',
            moveSnapshot: snapshot,
        });
    },

    // ============================================
    // ✅ НОВОЕ: ПОДТВЕРЖДЕНИЕ ХОДА
    // Превращает временный мипл в постоянный ИЛИ пропускает ход
    // ============================================
    confirmMeeple: () => {
        const state = get();

        // 🌟 НОВОЕ: валидация фазы
        if (state.phase !== 'placeMeeple') {
            logger.warn('game', 'game-slice-warn-5', 'confirmMeeple вызван не в фазе placeMeeple');
            return;
        }

        const snapshot = state.moveSnapshot;
        const preview = snapshot?.previewTile;
        if (!snapshot || !preview) return;
        const tileData = { x: preview.x, y: preview.y, rotation: preview.rotation };
        const selection = state.board.get(`${preview.x},${preview.y}`)?.meeple;
        const featureId = selection?.isTemporary ? selection.featureId : null;

        if (state.roomId !== null) {
            set({ phase: 'endTurn' });
            state.sendCommitMove(tileData, featureId === null ? null : { featureId });
            return;
        }

        const player = snapshot.players[state.currentTurn];
        if (!player) return;
        const clock = state.clockSnapshot;
        const receivedAt = Date.now();
        if (clock?.activePlayerId === player.id &&
            (clock.banksMs[player.id] ?? 0) <= receivedAt - clock.receivedAt) {
            state.expireLocalTurn();
            return;
        }

        const result = applyMove({ ...snapshot, currentTurn: state.currentTurn }, player.id, tileData, featureId);
        if (!result.ok) {
            toast.error(getErrorMessage(result.error));
            return;
        }
        const lastPlacedTiles = new Map(state.lastPlacedTiles);
        lastPlacedTiles.set(player.id, { x: tileData.x, y: tileData.y, color: player.color });
        const lastMove = state.deck.length === 0;
        const meeplePlaced = !!result.placedTile.meeple;
        const showPlacement = lastMove || result.regions.length > 0;
        if (!showPlacement) unqueuedPlacements.set(result.board, { meeplePlaced, placementStartedAt: receivedAt });
        state.publishWithPresentation({
            localMoveAcceptedAt: receivedAt,
            lastPlacedTiles,
            board: result.board,
            regionManager: result.regionManager,
            players: result.players,
            previewRegionManager: null,
            moveSnapshot: null,
            phase: 'endTurn',
        }, showPlacement
            ? { regions: result.regions, meeplePlaced }
            : undefined);
        logger.info('game', 'tile-placed', 'Локальный ход принят', {
            fields: { tiles: result.board.size },
        });
        const finishCurrentTurn = () => {
            const current = get();
            if (current.roomId === null && current.phase === 'endTurn' && current.board === result.board) {
                current.finishEndTurn();
            }
        };
        if (result.regions.length === 0 || lastMove) {
            finishCurrentTurn();
        } else {
            void state.whenScoreAnimationsIdle().then(completed => {
                if (completed) finishCurrentTurn();
            });
        }
    },

    // Локальные часы могут завершить ход во время выбора тайла или мипла.
    expireLocalTurn: () => {
        const state = get();
        if (state.roomId !== null) return;
        if (state.phase !== 'placeTile' && state.phase !== 'placeMeeple') return;

        const loser = state.players[state.currentTurn];
        if (!loser || state.timedOutPlayerIds.includes(loser.id)) return;

        // Незавершённый ход игрока без времени отменяем: если тайл уже подтверждён, но мипл ещё
        // не выбран, откатываем доску к состоянию до хода (тайл возвращается в «руку»)
        if (state.phase === 'placeMeeple' && state.moveSnapshot) {
            get().rollbackMove();
        }
        toast.warning(`⏰ У ${loser.name} вышло время — дальше он наблюдает за игрой`, { duration: 8000 });

        // Тайл из руки выбрасывается (в колоду не возвращается), превью отменяется
        set({
            previewTile: null,
            previewRegionManager: null,
            moveSnapshot: null,
            drawnTile: null,
        });

        // Игрок становится зрителем: очередь его пропускает, очки и миплы на доске остаются
        const timedOutPlayerIds = [...state.timedOutPlayerIds, loser.id];
        set({ timedOutPlayerIds, phase: 'startTurn' });

        const nextTurn = nextActiveTurn(state.players, state.currentTurn, timedOutPlayerIds);
        const activeCount = state.players.length - timedOutPlayerIds.length;

        // Остался один игрок (или колода пуста) — подводим итоги
        if (activeCount < 2 || get().deck.length === 0) {
            get().processEndGameInStore(nextTurn);
            return;
        }
        set({ currentTurn: nextTurn, phase: 'startTurn' });
    },

    finishEndTurn: () => {
        const state = get();
        const nextTurn = nextActiveTurn(state.players, state.currentTurn, state.timedOutPlayerIds);
        if (state.deck.length === 0) {
            state.processEndGameInStore(nextTurn);
            return;
        }
        set({ currentTurn: nextTurn, drawnTile: null, phase: 'startTurn' });
    },

    processEndGameInStore: (nextTurn: number) => {
        const state = get();
        const result = finalizeRegions(state.board, state.regionManager, state.players);
        state.publishWithPresentation(
            { board: result.board, regionManager: result.regionManager, players: result.players, phase: 'endTurn' },
            { regions: result.regions, finalScoring: true },
        );

        // После ВСЕХ анимаций — переходим в gameOver
        // (completed === false — игру закрыли во время анимации: gameOver не нужен)
        void get().whenScoreAnimationsIdle().then(completed => {
            const current = get();
            if (!completed || current.roomId !== null || current.phase !== 'endTurn' || current.board !== result.board) return;

            set({
                currentTurn: nextTurn,
                drawnTile: null,
                phase: 'gameOver',
                gameEndTime: Date.now(),
            });

            // 🌟 НОВОЕ: удаляем локальное сохранение при конце игры
            get().clearLocalSave();
            logger.info('game', 'game-ended', 'Партия завершена');
        });
    },

    // ============================================
    // 💾 АВТОСОХРАНЕНИЕ (локальная игра)
    // ============================================
    autoSaveLocalGame: () => {
        const state = get();
        // Сохраняем только локальную игру (не сетевую)
        if (state.roomId !== null) return;
        // Не сохраняем лобби или gameOver
        if (state.phase === 'lobby' || state.phase === 'gameOver') return;

        if (!state.content) return;
        const dataForSave: GameStateForSave = {
            content: state.content,
            board: state.board,
            regionManager: state.regionManager,
            players: state.players,
            deck: state.deck,
            currentTurn: state.currentTurn,
            phase: state.phase,
            drawnTile: state.drawnTile,
            totalTiles: state.totalTiles,
            lastPlacedTiles: state.lastPlacedTiles,
            showRegions: state.showRegions,
            showDeadCells: state.showDeadCells,
            enabledDeckView: state.enabledDeckView,
            gameStartTime: state.gameStartTime,
            lobbyPlayers: state.lobbyPlayers,
            clock: captureClock(state),
        };
        saveGameState(SAVE_KEYS.LOCAL, dataForSave);
    },

    // ============================================
    // 📂 ЗАГРУЗКА ЛОКАЛЬНОГО СОХРАНЕНИЯ
    // ============================================

    /**
     * 🌟 Загружает локальное сохранение.
     * Возвращает true если загрузка успешна.
     */
    loadLocalGame: () => {
        const data = loadGameState(SAVE_KEYS.LOCAL);
        if (!data) return false;

        // 🌟 ИСПРАВЛЕНО: data.board и data.lastPlacedTiles УЖЕ являются Map
        // (десериализованы в loadGameState → deserializeGameState)
        const regionManager = RegionManager.deserialize(data.regionManagerData);

        get().resetScoreAnimations({
            content: data.content,
            board: data.board,                   
            regionManager,
            players: data.players,
            deck: data.deck,
            deckCount: data.deck.length,
            currentTurn: data.currentTurn,
            phase: data.phase as GamePhase,
            drawnTile: data.drawnTile,
            totalTiles: data.totalTiles,
            lastPlacedTiles: data.lastPlacedTiles, 
            showRegions: data.showRegions,
            showDeadCells: data.showDeadCells,
            enabledDeckView: data.enabledDeckView,
            gameStartTime: data.gameStartTime ?? null,
            lobbyPlayers: data.lobbyPlayers || [],
            // 🕐 Часы восстанавливаются из сохранения (банки, зрители, контроль времени)
            ...restoreClock(data.clock, get().localTimeControl),
            previewTile: null,
            previewRegionManager: null,
            moveSnapshot: null,
        });
        return true;
    },

    /**
     * 🌟 Удаляет локальное сохранение.
     */
    clearLocalSave: () => {
        clearGameState(SAVE_KEYS.LOCAL);
    },

    // ============================================
    // 🐛 ДЕБАГ-СОХРАНЕНИЕ (ручное)
    // ============================================
    saveDebugGame: () => {
        if (!import.meta.env.DEV) return;
        const state = get();
        if (state.roomId !== null || state.phase === "lobby") return;

        if (!state.content) return;
        const dataForSave: GameStateForSave = {
            content: state.content,
            board: state.board,
            regionManager: state.regionManager,
            players: state.players,
            deck: state.deck,
            currentTurn: state.currentTurn,
            phase: state.phase,
            drawnTile: state.drawnTile,
            totalTiles: state.totalTiles,
            lastPlacedTiles: state.lastPlacedTiles,
            showRegions: state.showRegions,
            showDeadCells: state.showDeadCells,
            enabledDeckView: state.enabledDeckView,
            gameStartTime: state.gameStartTime,
            lobbyPlayers: state.lobbyPlayers,
            clock: captureClock(state),
        };
        saveGameState(SAVE_KEYS.DEBUG, dataForSave);
    },

    loadDebugGame: () => {
        if (!import.meta.env.DEV) return;
        const state = get();
        if (state.roomId !== null || state.phase === "lobby") return;

        const loaded = loadGameState(SAVE_KEYS.DEBUG);
        if (!loaded) {
            logger.warn('game', 'game-slice-warn-6', 'Нет дебаг-сохранения');
            return;
        }

        const regionManager = RegionManager.deserialize(loaded.regionManagerData);

        state.resetScoreAnimations({
            content: loaded.content,
            board: loaded.board,
            regionManager,
            players: loaded.players,
            deck: loaded.deck,
            deckCount: loaded.deck.length,
            currentTurn: loaded.currentTurn,
            phase: loaded.phase,
            drawnTile: loaded.drawnTile,
            totalTiles: loaded.totalTiles,
            lastPlacedTiles: loaded.lastPlacedTiles,
            showRegions: loaded.showRegions,
            showDeadCells: loaded.showDeadCells,
            enabledDeckView: loaded.enabledDeckView,
            gameStartTime: loaded.gameStartTime,
            lobbyPlayers: loaded.lobbyPlayers,
            ...restoreClock(loaded.clock, get().localTimeControl),
            // Сброс клиентского состояния
            previewTile: null,
            previewRegionManager: null,
            moveSnapshot: null,
        });
    },
});
