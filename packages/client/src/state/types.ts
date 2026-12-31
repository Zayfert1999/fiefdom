/** Типы клиентских срезов состояния, этапов анимации и сетевой сессии. */
import type { TileInstance, PlacedTile, PreviewTile, PlacedUnit, Player } from '@fiefdom/shared/game/types';
import type { RegionManager } from '@fiefdom/shared/game/regionManager';
import type { CompletedRegion } from '@fiefdom/shared/game/scoring';
import type { MoveAction } from '@fiefdom/shared/game/moveActions';
import type { UnitTypeId } from '@fiefdom/shared/game/unitRegistry';

export type GamePhase = 'lobby' | 'startTurn' | 'placeTile' | 'unitAction' | 'endTurn' | 'gameOver';

export type UnitActionSelection = Exclude<MoveAction, { type: 'skip' }>;

export interface UnitActionDraft {
    actions: readonly MoveAction[];
    availableTypes: readonly UnitTypeId[];
    unitType: UnitTypeId | null;
    selected: UnitActionSelection | null;
}

export interface CompletionAnimation {
    finalScoring?: boolean;
    returnStarted?: boolean;
    scoreRevealed?: boolean;
    region: CompletedRegion;
    startTime: number;
}

// Информация о последнем поставленном тайле игрока
export interface LastPlacedTile {
    x: number;
    y: number;
    color: string;  // Цвет игрока
}

// Снимок для атомарного применения хода содержит состояние до confirmPreview.
export interface MoveSnapshot {
    board: Map<string, PlacedTile>;
    regionManager: RegionManager;
    drawnTile: TileInstance;
    deck: TileInstance[];
    /** Игроки до хода для проверки и атомарного применения команды */
    players: Player[];
    previewTile: PreviewTile;
    previewTileRegionManager: RegionManager;
}

// 🎬 АНИМАЦИЯ УСТАНОВКИ ТАЙЛА/МИПЛА
// Запускается при получении обновления от сервера (ход другого игрока)
export interface PlacementAnimation {
    unitsStarted?: boolean;
    /** Тайл для анимации (если новый), иначе null */
    tile: PlacedTile | null;
    /** Фигурки, поставленные вместе с тайлом. */
    units: readonly PlacedUnit[];
    /** Время начала анимации */
    startTime: number;
}
