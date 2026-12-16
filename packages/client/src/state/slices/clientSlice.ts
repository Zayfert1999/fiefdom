/** Клиентские действия на доске: примерка, выбор мипла, обратная связь при отказе и откат хода. */
import type { StateCreator } from 'zustand';
import type { PreviewTile } from '@fiefdom/shared/game/types';
import type { RegionManager } from '@fiefdom/shared/game/regionManager';
import { applyTileToBoardAndRM, getValidRotations } from '@fiefdom/shared/game/tileUtils';
import type { GameStore } from '../useGameStore';
import type { MoveSnapshot, PlacementAnimation } from '../types';
import { audioManager } from '@/audio/audioManager';

export interface ClientSlice {
    // Preview (клиентское)
    previewTile: PreviewTile | null;
    previewRegionManager: RegionManager | null;
    moveSnapshot: MoveSnapshot | null;

    // Дебаг
    debugSelectedTile: { x: number; y: number } | null;

    // 🌟 НОВОЕ: Анимация установки тайла/мипла
    placementAnimation: PlacementAnimation | null;
    setPlacementAnimation: (animation: PlacementAnimation | null) => void;

    // Действия
    startPreview: (x: number, y: number) => void;
    rotatePreview: () => void;
    cancelPreview: () => void;
    rollbackMove: () => void;
    selectMeepleSpot: (featureId: string, x: number, y: number) => void;
    removePlacedMeeple: () => void;
    setDebugSelectedTile: (coords: { x: number; y: number } | null) => void;
    debugForceEndGame: () => void;
}

export const createClientSlice: StateCreator<GameStore, [], [], ClientSlice> = (set, get) => ({
    // Начальное состояние
    previewTile: null,
    previewRegionManager: null,
    moveSnapshot: null,
    debugSelectedTile: null,
    placementAnimation: null,

    // ============================================
    // 👁️ НАЧАЛО ПРИМЕРКИ
    // Вызывается при клике на валидную ячейку
    // ============================================
    startPreview: (x, y) => {
        const state = get();

        // 🌟 НОВОЕ: валидация фазы
        if (state.phase !== 'placeTile') {
            console.warn(`⚠️ [Store] startPreview вызван не в фазе placeTile (текущая: ${state.phase})`);
            return;
        }

        if (!state.drawnTile || state.phase !== 'placeTile') {
            console.warn('⚠️ [Store] Нельзя начать примерку: нет тайла или неверная фаза');
            return;
        }

        // 🌟 Получаем все валидные повороты для этой позиции
        const validRotations = getValidRotations(state.drawnTile, state.board, x, y);
        if (validRotations.length === 0) {
            console.warn(`⚠️ [Store] Нет валидных поворотов для (${x}, ${y})`);
            return;
        }

        const rotation = validRotations[0];

        // 🌟 Используем общую утилиту
        const { newRM: previewTileRM } = applyTileToBoardAndRM(
            state.board,
            state.regionManager,
            state.drawnTile,
            x, y, rotation
        );

        set({
            previewTile: {
                tile: state.drawnTile,
                x, y,
                rotation,
                displayRotation: rotation,
                validRotations,
                currentRotationIndex: 0,
            },
            previewRegionManager: previewTileRM,
        });

        console.log(`👁️ [Store] Примерка начата: (${x}, ${y}), поворот ${rotation}°, валидных поворотов: ${validRotations.length}`);
    },

    // ============================================
    // 🔄 ПОВОРОТ ПРИМЕРКИ
    // Вызывается при клике на preview-тайл
    // ============================================
    rotatePreview: () => {
        const state = get();
        if (!state.previewTile) return;

        const { tile, x, y, rotation, displayRotation, validRotations, currentRotationIndex } = state.previewTile;

        // 🌟 Если только один валидный поворот — поворачивать некуда
        if (validRotations.length <= 1) {
            console.log(`🔄 [Store] Поворот заблокирован: только 1 валидный поворот (${validRotations[0]}°)`);
            return;
        }

        const nextIndex = (currentRotationIndex + 1) % validRotations.length;
        const newRotation = validRotations[nextIndex];
        
        // 🌟 НОВОЕ: вычисляем кратчайшую дельту
        // По часовой: 0→90 = +90, 270→0 = +90
        // Против часовой: 0→270 = -90, 90→0 = -90
        let delta = (newRotation - rotation + 360) % 360;
        if (delta > 180) {
            delta -= 360;  // Против часовой ближе
        }
        const newDisplayRotation = displayRotation + delta;

        // 🌟 Используем общую утилиту
        const { newRM: previewTileRM } = applyTileToBoardAndRM(
            state.board,
            state.regionManager,
            tile,
            x, y, newRotation
        );

        set({
            previewTile: {
                ...state.previewTile,
                rotation: newRotation,
                displayRotation: newDisplayRotation,
                currentRotationIndex: nextIndex,
            },
            previewRegionManager: previewTileRM,
        });

        console.log(`🔄 [Store] Поворот примерки: ${newRotation}° (${nextIndex + 1}/${validRotations.length})`);
    },

    // ============================================
    // ❌ НОВОЕ: ОТМЕНА ПРИМЕРКИ
    // Возвращает тайл в руку
    // ============================================
    cancelPreview: () => {
        set({
            previewTile: null,
            previewRegionManager: null,
        });
        console.log(`❌ [Store] Примерка отменена`);
    },

    // ============================================
    // ↩️ ОТКАТ УСТАНОВКИ ТАЙЛА
    // Восстанавливает состояние ДО confirmPreview,
    // ВКЛЮЧАЯ preview-тайл на той же позиции
    // ============================================
    rollbackMove: () => {
        const state = get();

        if (state.phase !== 'placeMeeple') {
            console.warn('⚠️ [Store] Откат возможен только в фазе placeMeeple');
            return;
        }

        if (!state.moveSnapshot) {
            console.warn('⚠️ [Store] Нет snapshot для отката');
            return;
        }

        const {
            board,
            regionManager,
            drawnTile,
            deck,
            players,

            previewTile,
            previewTileRegionManager
        } = state.moveSnapshot;

        set({
            board,
            regionManager,
            drawnTile,
            deck,
            // 🌟 Возвращаем игроков: иначе мипл, взятый для временной постановки, терялся бы при откате
            players,
            previewTile,
            previewRegionManager: previewTileRegionManager,
            phase: 'placeTile',
            moveSnapshot: null,
        });

        console.log(`↩️ [Store] Ход откатён, preview восстановлен на (${previewTile.x}, ${previewTile.y})`);
    },

    // ============================================
    // 🔶 НОВОЕ: ВЫБОР СПОТА ДЛЯ ВРЕМЕННОГО МИПЛА
    // Ставит временный мипл в board с isTemporary: true
    // ============================================
    selectMeepleSpot: (featureId, mx, my) => {
        const state = get();
        const preview = state.moveSnapshot?.previewTile;
        const player = state.players[state.currentTurn];
        if (state.phase !== 'placeMeeple' || !preview || !player || player.meepleCount <= 0) return;

        const tileKey = `${preview.x},${preview.y}`;
        const tile = state.board.get(tileKey);
        const featureKey = `${tileKey}:${featureId}`;
        if (!tile?.features.some(feature => feature.id === featureId && feature.meepleSpot) ||
            !state.regionManager.canPlaceMeeple(featureKey) || !Number.isFinite(mx) || !Number.isFinite(my)) {
            audioManager.playSfx('invalid');
            return;
        }

        // Примерка видна на сцене, но запас игрока меняется только при подтверждении.
        const newBoard = new Map(state.board);
        newBoard.set(tileKey, {
            ...tile,
            meeple: { playerId: player.id, featureId, color: player.color, x: mx, y: my, isTemporary: true },
        });
        const previewRegionManager = state.regionManager.clone();
        previewRegionManager.addMeeple(featureKey, player.id);
        previewRegionManager.addOwner(featureKey, player.id);
        set({ board: newBoard, previewRegionManager });
    },

    removePlacedMeeple: () => {
        const state = get();
        const preview = state.moveSnapshot?.previewTile;
        if (state.phase !== 'placeMeeple' || !preview) return;
        const key = `${preview.x},${preview.y}`;
        const tile = state.board.get(key);
        if (!tile?.meeple?.isTemporary) return;
        const board = new Map(state.board);
        board.set(key, { ...tile, meeple: undefined });
        set({ board, previewRegionManager: null });
    },

    // ============================================
    // 🎨 UI-действия
    // ============================================
    debugForceEndGame: () => {
        const state = get();
        if (!import.meta.env.DEV || state.roomId !== null || state.phase === 'lobby') return;
        console.log('🐛 [DEBUG] Принудительный конец игры');
        const nextTurn = (state.currentTurn + 1) % state.players.length;

        // Очищаем колоду
        set({ deck: [] });

        // Запускаем процесс конца игры
        get().processEndGameInStore(nextTurn);
    },

    setDebugSelectedTile: (coords) => {
        set({ debugSelectedTile: coords });
    },

    setPlacementAnimation: (animation) => {
        set({ placementAnimation: animation });
    },
});
