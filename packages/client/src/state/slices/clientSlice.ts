/** Клиентские действия на доске: примерка, выбор фигурки и откат хода. */
import { createPlacedUnit, getPlacedUnits, withPlacedUnits } from '@fiefdom/shared/game/placedUnits';
import { checkUnitPlacement } from '@fiefdom/shared/game/moveActions';
import type { UnitTypeId } from '@fiefdom/shared/game/unitRegistry';
import { logger } from '@/utils/logger';
import type { StateCreator } from 'zustand';
import type { PreviewTile, Spot } from '@fiefdom/shared/game/types';
import type { RegionManager } from '@fiefdom/shared/game/regionManager';
import { applyTileToBoardAndRM, getValidRotations } from '@fiefdom/shared/game/tileUtils';
import type { GameStore } from '../useGameStore';
import type { MoveSnapshot, PlacementAnimation, UnitActionDraft, UnitActionSelection } from '../types';
import { audioManager } from '@/audio/audioManager';
import { activeUnitDraft, matchesPlacementChoice } from '../unitActionSelectors';

export interface ClientSlice {
    previewTile: PreviewTile | null;
    previewRegionManager: RegionManager | null;
    moveSnapshot: MoveSnapshot | null;
    unitActionDraft: UnitActionDraft | null;

    debugSelectedTile: { x: number; y: number } | null;
    placementAnimation: PlacementAnimation | null;
    setPlacementAnimation: (animation: PlacementAnimation | null) => void;

    startPreview: (x: number, y: number) => void;
    rotatePreview: () => void;
    cancelPreview: () => void;
    rollbackMove: () => void;
    selectUnitType: (unitType: UnitTypeId) => void;
    selectUnitAction: (action: UnitActionSelection, spot?: Spot) => void;
    clearUnitSelection: () => void;
    setDebugSelectedTile: (coords: { x: number; y: number } | null) => void;
    debugForceEndGame: () => void;
}

function previewUnitSelection(state: GameStore, action: UnitActionSelection | null, spot?: Spot) {
    const preview = state.moveSnapshot?.previewTile;
    const player = state.players[state.currentTurn];
    if (!preview || !player) return null;
    const key = `${preview.x},${preview.y}`;
    const tile = state.board.get(key);
    if (!tile) return null;
    const units = getPlacedUnits(tile).filter(unit => !unit.isTemporary);
    let previewRegionManager: RegionManager | null = null;
    if (action?.type === 'placeUnit') {
        if (!spot || !Number.isFinite(spot.x) || !Number.isFinite(spot.y) ||
            !checkUnitPlacement(player, state.regionManager, key, tile, action).ok) return null;
        units.push(createPlacedUnit({
            playerId: player.id, featureId: action.featureId, color: player.color, ...spot, isTemporary: true,
        }, action.unitType));
        previewRegionManager = state.regionManager.clone();
        previewRegionManager.addUnit(`${key}:${action.featureId}`, player.id, action.unitType);
    }
    const board = new Map(state.board);
    board.set(key, withPlacedUnits(tile, units));
    return { board, previewRegionManager };
}

function sameUnitAction(a: UnitActionSelection, b: UnitActionSelection | null) {
    return a.type === 'placeUnit'
        ? b?.type === 'placeUnit' && a.unitType === b.unitType && a.featureId === b.featureId
        : b?.type === 'recallUnit' && a.tileKey === b.tileKey && a.unitId === b.unitId;
}

export const createClientSlice: StateCreator<GameStore, [], [], ClientSlice> = (set, get) => ({
    previewTile: null,
    previewRegionManager: null,
    moveSnapshot: null,
    unitActionDraft: null,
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

        if (state.phase !== 'unitAction') {
            logger.warn('game', 'client-slice-warn-4', 'Откат возможен только в фазе unitAction');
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
            unitActionDraft: null,
        });
    },
    selectUnitType: unitType => {
        const state = get();
        const draft = activeUnitDraft(state);
        const tile = state.moveSnapshot?.previewTile;
        if (state.phase !== 'unitAction' || !draft || !tile ||
            draft.unitType === unitType || !draft.availableTypes.includes(unitType)) return;
        const selected = draft.selected;
        const nextPlacement = selected?.type === 'placeUnit' ? draft.actions.find(action =>
            action.type === 'placeUnit' && action.unitType === unitType && action.featureId === selected.featureId) : undefined;
        if (nextPlacement?.type === 'placeUnit') {
            const spot = getPlacedUnits(state.board.get(`${tile.x},${tile.y}`)).find(unit => unit.isTemporary);
            const preview = previewUnitSelection(state, nextPlacement, spot && { x: spot.x, y: spot.y });
            if (preview) {
                set({ ...preview, unitActionDraft: { ...draft, unitType, selected: nextPlacement } });
                return;
            }
        }
        const preview = selected ? previewUnitSelection(state, null) : null;
        set({ ...preview, unitActionDraft: { ...draft, unitType, selected: null } });
    },
    selectUnitAction: (action, spot) => {
        const state = get();
        const draft = activeUnitDraft(state);
        if (!draft) return;
        const unitType = action.type === 'placeUnit' ? action.unitType
            : getPlacedUnits(state.board.get(action.tileKey)).find(unit => unit.id === action.unitId)?.unitType;
        if (!unitType || (action.type === 'placeUnit' && !matchesPlacementChoice(draft, action)) || !draft.actions.some(candidate =>
            candidate.type !== 'skip' && sameUnitAction(action, candidate))) {
            audioManager.playSfx('invalid');
            return;
        }
        if (sameUnitAction(action, draft.selected)) {
            state.clearUnitSelection();
            return;
        }
        const preview = previewUnitSelection(state, action, spot);
        if (preview) set({ ...preview, unitActionDraft: { ...draft, unitType, selected: action } });
        else audioManager.playSfx('invalid');
    },
    clearUnitSelection: () => {
        const state = get();
        const draft = activeUnitDraft(state);
        if (state.phase !== 'unitAction' || !draft?.selected) return;
        const preview = previewUnitSelection(state, null);
        if (preview) set({ ...preview, unitActionDraft: { ...draft, selected: null } });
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
