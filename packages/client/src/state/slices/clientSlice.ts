/** Клиентские действия на доске: примерка, выбор мипла, обратная связь при отказе и откат хода. */
import { logger } from '@/utils/logger';
import type { StateCreator } from 'zustand';
import type { PreviewTile } from '@fiefdom/shared/game/types';
import type { RegionManager } from '@fiefdom/shared/game/regionManager';
import { applyTileToBoardAndRM, getValidRotations } from '@fiefdom/shared/game/tileUtils';
import type { GameStore } from '../useGameStore';
import type { MoveSnapshot, PlacementAnimation } from '../types';
import { audioManager } from '@/audio/audioManager';

export interface ClientSlice {
    previewTile: PreviewTile | null;
    previewRegionManager: RegionManager | null;
    moveSnapshot: MoveSnapshot | null;

    debugSelectedTile: { x: number; y: number } | null;
    placementAnimation: PlacementAnimation | null;
    setPlacementAnimation: (animation: PlacementAnimation | null) => void;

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
    previewTile: null,
    previewRegionManager: null,
    moveSnapshot: null,
    debugSelectedTile: null,
    placementAnimation: null,

    startPreview: (x, y) => {
        const state = get();
        if (state.phase !== 'placeTile') {
            logger.warn('game', 'client-slice-warn', 'startPreview вызван не в фазе placeTile');
            return;
        }

        if (!state.drawnTile || state.phase !== 'placeTile') {
            logger.warn('game', 'client-slice-warn-2', 'Нельзя начать примерку: нет тайла или неверная фаза');
            return;
        }

        const validRotations = getValidRotations(state.drawnTile, state.board, x, y);
        if (validRotations.length === 0) {
            logger.warn('game', 'client-slice-warn-3', 'Для клетки нет допустимых поворотов');
            return;
        }

        const rotation = validRotations[0];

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
    },

    rotatePreview: () => {
        const state = get();
        if (!state.previewTile) return;

        const { tile, x, y, rotation, displayRotation, validRotations, currentRotationIndex } = state.previewTile;

        if (validRotations.length <= 1) {
            return;
        }

        const nextIndex = (currentRotationIndex + 1) % validRotations.length;
        const newRotation = validRotations[nextIndex];
        // По часовой: 0→90 = +90, 270→0 = +90
        // Против часовой: 0→270 = -90, 90→0 = -90
        let delta = (newRotation - rotation + 360) % 360;
        if (delta > 180) {
            delta -= 360;  // Против часовой ближе
        }
        const newDisplayRotation = displayRotation + delta;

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
    },
    cancelPreview: () => {
        set({
            previewTile: null,
            previewRegionManager: null,
        });
    },

    // Откат восстанавливает примерку на той же клетке.
    rollbackMove: () => {
        const state = get();

        if (state.phase !== 'placeMeeple') {
            logger.warn('game', 'client-slice-warn-4', 'Откат возможен только в фазе placeMeeple');
            return;
        }

        if (!state.moveSnapshot) {
            logger.warn('game', 'client-slice-warn-5', 'Нет snapshot для отката');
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
            players,
            previewTile,
            previewRegionManager: previewTileRegionManager,
            phase: 'placeTile',
            moveSnapshot: null,
        });
    },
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

    debugForceEndGame: () => {
        const state = get();
        if (!import.meta.env.DEV || state.roomId !== null || state.phase === 'lobby') return;
        const nextTurn = (state.currentTurn + 1) % state.players.length;

        set({ deck: [] });

        get().processEndGameInStore(nextTurn);
    },

    setDebugSelectedTile: (coords) => {
        set({ debugSelectedTile: coords });
    },

    setPlacementAnimation: (animation) => {
        set({ placementAnimation: animation });
    },
});
