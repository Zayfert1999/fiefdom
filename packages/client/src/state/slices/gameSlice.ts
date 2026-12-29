// Локальный цикл партии, восстановление снимков и передача итогов слою показа.
// Зерно экземпляра переносится из руки на доску и сохраняется вместе с партией.
import { getPlacedUnits } from '@fiefdom/shared/game/placedUnits';
import { MEEPLE_UNIT_ID } from '@fiefdom/shared/game/unitInventory';
import { activeUnitDraft } from '../unitActionSelectors';
import { logger } from '@/utils/logger';
import type { StateCreator } from 'zustand';
import type { GameStore } from '../useGameStore';
import type { GamePhase, LastPlacedTile, CompletionAnimation, MoveSnapshot } from '../types';
import type { Player, PlayerProfile, PlacedTile, TileInstance, FeatureType } from '@fiefdom/shared/game/types';
import { getPreparedActions, prepareMovePlacement } from '@fiefdom/shared/game/moveActions';
import {
    SAVE_KEYS,
    saveGameState,
    loadGameState,
    clearGameState,
    type GameStateForSave,
    type SavedClockState,
    type DeserializedGameState,
} from '@/state/gameSaveManager';
import { RegionManager } from '@fiefdom/shared/game/regionManager';
import { drawPlayableTile } from '@fiefdom/shared/game/deck';
import { initializeGame } from '@fiefdom/shared/game/initializeGame';
import { generateGameSeed } from '@fiefdom/shared/prng/seedRandom';
import type { GameConfig } from '@fiefdom/shared/game/gameConfig';
import type { ResolvedGameContent } from '@fiefdom/shared/content/types';
import { finalizeRegions } from '@fiefdom/shared/game/applyRegions';
import { applyMove } from '@fiefdom/shared/game/applyMove';
import { protocolErrorKey } from '@/i18n/protocolError';
import { toast } from '@/state/useToastStore';
import { normalizeTimeControl, type TimeControl } from '@fiefdom/shared/game/fischerClock';
import { withTileMarkerStart } from './presentationSlice';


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
    confirmUnitAction: () => void;

    // Вспомогательные функции
    finishEndTurn: () => void;
    /** 🕐 Локальная игра: банк времени игрока исчерпан — он больше не ходит (зритель) */
    expireLocalTurn: () => void;
    processEndGameInStore: (nextTurn: number) => void;

    // Авто-сохранение игры
    autoSaveLocalGame: () => void;
    loadLocalGame: () => boolean;
    clearLocalSave: () => void;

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
    const previous = saved.timeControl;
    // Ограничения новых настроек не меняют банк и инкремент уже сохранённой партии.
    const timeControl = previous
        ? (Number.isInteger(previous.baseSeconds) && previous.baseSeconds >= 60 && previous.baseSeconds <= 1800 &&
            Number.isInteger(previous.incrementSeconds) && previous.incrementSeconds >= 0 && previous.incrementSeconds <= 30
            ? previous : normalizeTimeControl(previous))
        : null;
    return {
        gameTimeControl: timeControl,
        clockSnapshot: timeControl && saved.banksMs
            ? { banksMs: saved.banksMs, activePlayerId: null, receivedAt: Date.now() }
            : null,
        timedOutPlayerIds: Array.isArray(saved.timedOutPlayerIds) ? saved.timedOutPlayerIds : [],
    };
}

function restoreLocalCheckpoint(data: DeserializedGameState, fallback: TimeControl | null) {
    const { clock, savedAt, ...game } = data;
    const timers = restoreClock(clock, fallback);
    // В сохранении во время показа ход уже принят. При загрузке открываем
    // очередь следующего игрока либо сразу восстанавливаем итоговый счёт.
    const acceptedMove = game.phase === 'endTurn';
    const nextTurn = acceptedMove
        ? nextActiveTurn(game.players, game.currentTurn, timers.timedOutPlayerIds)
        : game.currentTurn;
    const finished = acceptedMove &&
        (game.deck.length === 0 || game.players.length - timers.timedOutPlayerIds.length < 2);
    const finalized = finished ? finalizeRegions(game.board, game.regionManager, game.players, game.content.scoreCategories) : null;
    const phase: GamePhase = finished ? 'gameOver' : acceptedMove ? 'startTurn' : game.phase;
    return {
        ...game,
        ...(finalized ? { board: finalized.board, players: finalized.players, regionManager: finalized.regionManager } : {}),
        ...timers,
        phase,
        currentTurn: nextTurn,
        drawnTile: acceptedMove ? null : game.drawnTile,
        gameEndTime: phase === 'gameOver' ? savedAt : null,
        deckCount: game.deck.length,
        localMoveAcceptedAt: null,
        previewTile: null,
        previewRegionManager: null,
        moveSnapshot: null,
        unitActionDraft: null,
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


    // 🎮 ИНИЦИАЛИЗАЦИЯ ИГРЫ
    initGame: (newPlayers, config) => {
        const initial = initializeGame({
            config,
            players: newPlayers,
            seed: generateGameSeed(),
            deriveGeometrySeed: seed => seed,
        });

        get().resetScoreAnimations({
            ...initial,
            showRegions: config.showRegions ?? true,
            deckCount: initial.deck.length,
            phase: 'startTurn',
            debugSelectedTile: null,
            previewTile: null,
            previewRegionManager: null,
            moveSnapshot: null,
            unitActionDraft: null,
            lastPlacedTiles: new Map(),
        });
    },

    // 🎴 ВЫДАЧА ТАЙЛА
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

        const { drawnTile, newDeck } = drawPlayableTile(state.deck, state.board);
        const placement = unqueuedPlacements.get(state.board);
        unqueuedPlacements.delete(state.board);

        if (!drawnTile) {
            // 🌟 Играбельных тайлов нет → конец игры С финальным подсчётом (как на сервере).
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

        // Автосохранение в начале локального хода.
        if (state.roomId === null) {
            get().autoSaveLocalGame();
        }
    },
    // Применяет preview-тайл к доске
    confirmPreview: () => {
        const state = get();
        if (state.phase !== 'placeTile') {
            logger.warn('game', 'game-slice-warn-3', 'confirmPreview вызван не в фазе placeTile');
            return;
        }

        if (!state.previewTile || !state.previewRegionManager) {
            logger.warn('game', 'game-slice-warn-4', 'Нет preview-тайла для подтверждения');
            return;
        }

        const move = prepareMovePlacement(state.board, state.regionManager, state.previewTile.tile, state.previewTile);
        const player = state.players[state.currentTurn];
        if (!move.ok || !player || (state.roomId !== null && player.id !== state.playerId)) return;
        const actions = getPreparedActions(move, player);
        const actionable = new Set(actions.flatMap(action => {
            if (action.type === 'placeUnit') return [action.unitType];
            if (action.type === 'recallUnit') {
                const unit = getPlacedUnits(move.board.get(action.tileKey)).find(unit => unit.id === action.unitId);
                return unit ? [unit.unitType] : [];
            }
            return [];
        }));
        const types = Object.keys(player.inventory);
        const availableTypes = types.filter(type => actionable.has(type));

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

        set({
            board: move.board,
            regionManager: move.regionManager,
            previewRegionManager: null,
            previewTile: null,
            drawnTile: null,
            phase: 'unitAction',
            moveSnapshot: snapshot,
            unitActionDraft: { actions, availableTypes,
                unitType: actionable.has(MEEPLE_UNIT_ID) ? MEEPLE_UNIT_ID : availableTypes[0] ?? types[0] ?? null,
                selected: null },
        });
        // Пропуск отправляется тем же путём, что и обычное подтверждение.
        // Список Shared уже учитывает отзыв аббата даже при пустом запасе.
        if (actions.length === 1) get().confirmUnitAction();
    },
    // Подтверждает выбранное действие или пропуск вместе с установкой тайла.
    confirmUnitAction: () => {
        const state = get();
        if (state.phase !== 'unitAction') {
            logger.warn('game', 'game-slice-warn-5', 'confirmUnitAction вызван не в фазе unitAction');
            return;
        }

        const snapshot = state.moveSnapshot;
        const preview = snapshot?.previewTile;
        const draft = activeUnitDraft(state);
        if (!snapshot || !preview || !draft) return;
        const tileData = { x: preview.x, y: preview.y, rotation: preview.rotation };
        const action = draft.selected ?? { type: 'skip' } as const;

        if (state.roomId !== null) {
            if (state.players[state.currentTurn]?.id !== state.playerId) return;
            set({ phase: 'endTurn', unitActionDraft: null });
            state.sendCommitMove(tileData, action);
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

        const result = applyMove({ ...snapshot, currentTurn: state.currentTurn }, player.id, tileData, action);
        if (!result.ok) {
            toast.error(protocolErrorKey(result.error));
            return;
        }
        const lastPlacedTiles = new Map(state.lastPlacedTiles);
        lastPlacedTiles.set(player.id, { x: tileData.x, y: tileData.y, color: player.color });
        const lastMove = state.deck.length === 0;
        const meeplePlaced = getPlacedUnits(result.placedTile).length > 0;
        const showPlacement = lastMove || result.regions.length > 0;
        if (!showPlacement) unqueuedPlacements.set(result.board, { meeplePlaced, placementStartedAt: receivedAt });
        state.publishWithPresentation({
            localMoveAcceptedAt: receivedAt,
            lastPlacedTiles,
            tileMarkerStarts: withTileMarkerStart(state.tileMarkerStarts, lastPlacedTiles, tileData, receivedAt),
            board: result.board,
            regionManager: result.regionManager,
            players: result.players,
            previewRegionManager: null,
            moveSnapshot: null,
            unitActionDraft: null,
            phase: 'endTurn',
        }, showPlacement
            ? { regions: result.regions, meeplePlaced }
            : undefined);
        // Подписчик часов уже применил инкремент. Очки и возврат должны быть
        // сохранены даже при закрытии вкладки до конца визуального показа.
        if (get().board === result.board) get().autoSaveLocalGame();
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
        if (state.phase !== 'placeTile' && state.phase !== 'unitAction') return;

        const loser = state.players[state.currentTurn];
        if (!loser || state.timedOutPlayerIds.includes(loser.id)) return;

        // Незавершённый ход игрока без времени отменяем: если тайл уже подтверждён, но мипл ещё
        // не выбран, откатываем доску к состоянию до хода (тайл возвращается в «руку»)
        if (state.phase === 'unitAction' && state.moveSnapshot) {
            get().rollbackMove();
        }
        toast.warning('notice.timedOutPlayer', { values: { name: loser.name }, duration: 8000 });

        // Тайл из руки выбрасывается (в колоду не возвращается), превью отменяется
        set({
            previewTile: null,
            previewRegionManager: null,
            moveSnapshot: null,
            unitActionDraft: null,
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
        if (!state.content) return;
        const result = finalizeRegions(state.board, state.regionManager, state.players, state.content.scoreCategories);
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
            get().clearLocalSave();
            logger.info('game', 'game-ended', 'Партия завершена');
        });
    },

    // 💾 АВТОСОХРАНЕНИЕ (локальная игра)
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

    // 📂 ЗАГРУЗКА ЛОКАЛЬНОГО СОХРАНЕНИЯ

    /**
     * 🌟 Загружает локальное сохранение.
     * Возвращает true если загрузка успешна.
     */
    loadLocalGame: () => {
        const data = loadGameState(SAVE_KEYS.LOCAL);
        if (!data) return false;
        const checkpoint = restoreLocalCheckpoint(data, get().localTimeControl);
        get().resetScoreAnimations(checkpoint);
        if (checkpoint.phase === 'gameOver') clearGameState(SAVE_KEYS.LOCAL);
        return true;
    },

    /**
     * 🌟 Удаляет локальное сохранение.
     */
    clearLocalSave: () => {
        clearGameState(SAVE_KEYS.LOCAL);
    },

    // 🐛 ДЕБАГ-СОХРАНЕНИЕ (ручное)
    saveDebugGame: () => {
        if (!import.meta.env.DEV) return;
        const state = get();
        if (state.roomId !== null || state.phase === "lobby") return;

        if (!state.content) return;
        // Черновик хода остаётся в памяти. Сохраняем состояние перед примеркой.
        const draft = state.phase === 'unitAction' ? state.moveSnapshot : null;
        const dataForSave: GameStateForSave = {
            content: state.content,
            board: draft?.board ?? state.board,
            regionManager: draft?.regionManager ?? state.regionManager,
            players: draft?.players ?? state.players,
            deck: draft?.deck ?? state.deck,
            currentTurn: state.currentTurn,
            phase: draft ? 'placeTile' : state.phase,
            drawnTile: draft?.drawnTile ?? state.drawnTile,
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

        state.resetScoreAnimations(restoreLocalCheckpoint(loaded, state.localTimeControl));
    },
});
