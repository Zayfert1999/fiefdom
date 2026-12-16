/** Типы клиентских срезов состояния, этапов анимации и сетевой сессии. */
import type { TileInstance, PlacedTile, PreviewTile, PlacedMeeple, Player } from '@fiefdom/shared/game/types';
import type { RegionManager } from '@fiefdom/shared/game/regionManager';
import type { CompletedRegion } from '@fiefdom/shared/game/scoring';

export type GamePhase = 'lobby' | 'startTurn' | 'placeTile' | 'placeMeeple' | 'endTurn' | 'gameOver';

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

// 🌟 НОВОЕ: Snapshot содержит ВСЁ состояние до confirmPreview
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

// ============================================
// 🎬 АНИМАЦИЯ УСТАНОВКИ ТАЙЛА/МИПЛА
// Запускается при получении обновления от сервера (ход другого игрока)
// ============================================
export interface PlacementAnimation {
    meepleStarted?: boolean;
    /** Тайл для анимации (если новый), иначе null */
    tile: PlacedTile | null;
    /** Мипл для анимации (если есть), иначе null */
    meeple: PlacedMeeple | null;
    /** Время начала анимации */
    startTime: number;
}
