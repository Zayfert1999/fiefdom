// packages/client/src/network/stateSync/applyServerState.ts
// Применение серверного снимка и подготовка показа новых ходов соперников.
// Используется в gameHandlers при получении game:started / game:state-update.

import { useGameStore } from '@/state/useGameStore';
import { restoreGameContent } from '@fiefdom/shared/content/resolveGameContent';
import type { ResolvedGameContent } from '@fiefdom/shared/content/types';
import { toast } from '@/state/useToastStore';
import { RegionManager } from '@fiefdom/shared/game/regionManager';
import type { PlacedTile, PlacedMeeple } from '@fiefdom/shared/game/types';
import type { SerializedGameState } from '@fiefdom/shared/serialization/serialization';
import type { GamePhase } from '@/state/types';
import { netLog } from '@/network/netLog';

/**
 * 🌟 Применяет состояние сервера к клиентскому store.
 *
 * Особенности:
 * - Десериализует board (Record → Map) и regionManager
 * - Анимации завершения регионов живут в presentationSlice (ghostMeeples) и от доски не зависят
 * - Сбрасывает клиентское preview-состояние
 *
 * @param gameState Сериализованное состояние от сервера
 * @param options.animate Запускать ли анимацию для нового тайла/мипла
 */
export function applyServerState(
  gameState: SerializedGameState,
  options?: { animate?: boolean }
): boolean {
  const currentState = useGameStore.getState();
  const animate = options?.animate && currentState.isConnected && !currentState.isReconnecting &&
    !currentState.isReconnectingToRoom && currentState.phase !== 'lobby' && gameState.phase !== 'gameOver';
  let content: ResolvedGameContent;
  try {
    content = restoreGameContent(gameState.expansions);
  } catch (error) {
    // Сохраняем токен сессии, чтобы совместимый клиент мог вернуться в комнату.
    // Переподключение без данных комнаты запускает обычную проверку активной сессии.
    currentState.disconnectFromServer();
    currentState.exitToLobby();
    useGameStore.setState({ isReconnectingToRoom: false });
    const message = error instanceof Error ? error.message : String(error);
    currentState.setReconnectError(message);
    toast.error(message, { dedupeKey: 'game-content', duration: 8000 });
    currentState.connectToServer();
    return false;
  }

  netLog(`📥 [StateSync] Применение состояния сервера к store`);

  // ============================================
  // 🗺️ ДЕСЕРИАЛИЗАЦИЯ ДОСКИ
  // ============================================
  const board = new Map<string, PlacedTile>(
    Object.entries(gameState.board)
  );

  // ============================================
  // 🌐 ДЕСЕРИАЛИЗАЦИЯ REGION MANAGER
  // ============================================
  const regionManager = RegionManager.deserialize(gameState.regionManager);

  // ============================================
  // 🎨 ДЕСЕРИАЛИЗАЦИЯ ПОДСВЕТКИ ПОСЛЕДНИХ ТАЙЛОВ
  // ============================================
  const lastPlacedTiles = new Map<string, { x: number; y: number; color: string }>(
    Object.entries(gameState.lastPlacedTiles)
  );

  // ============================================
  // 🎬 ПОИСК НОВОГО ТАЙЛА/МИПЛА ЧЕРЕЗ lastPlacedTiles
  // ============================================
  let placementAnimation = animate ? currentState.placementAnimation : null;
  if (animate) {
    let animatedTile: PlacedTile | null = null;
    let animatedMeeple: PlacedMeeple | null = null;

    // Сравниваем старый и новый lastPlacedTiles
    for (const [playerId, newLast] of Object.entries(gameState.lastPlacedTiles)) {
      if (playerId === currentState.playerId) continue;
      const oldLast = currentState.lastPlacedTiles.get(playerId);

      // Проверяем, изменились ли координаты
      if (!oldLast || oldLast.x !== newLast.x || oldLast.y !== newLast.y) {
        const tileKey = `${newLast.x},${newLast.y}`;
        const oldTile = currentState.board.get(tileKey);
        const newTile = board.get(tileKey);

        if (newTile) {
          if (!oldTile) {
            // Тайл НОВЫЙ — анимировать тайл (и мипла если есть)
            animatedTile = newTile;
            animatedMeeple = newTile.meeple ?? null;
            netLog(`🎬 [StateSync] Новый тайл найден: (${newLast.x}, ${newLast.y})`);
          }
        }
        break;  // За один ход только один игрок делает ход
      }
    }

    if (animatedTile || animatedMeeple) {
      placementAnimation = {
        tile: animatedTile,
        meeple: animatedMeeple,
        startTime: Date.now(),
      };
      netLog(`🎬 [StateSync] Анимация установки запущена`);
    }
  }

  // ============================================
  // 💾 ПРИМЕНЕНИЕ К STORE
  // ============================================
  useGameStore.setState({
    content,
    deck: [],
    board,
    regionManager,
    players: gameState.players,
    currentTurn: gameState.currentTurn,
    phase: gameState.phase as GamePhase,
    drawnTile: gameState.drawnTile,
    totalTiles: gameState.totalTiles,
    deckCount: gameState.deckCount ?? 0,
    lastPlacedTiles,
    placementAnimation,
    // Сбрасываем клиентское preview-состояние
    previewTile: null,
    previewRegionManager: null,
    moveSnapshot: null,
  });

  // ============================================
  // 📋 ЛОГ ИТОГА
  // ============================================
  netLog(
    `📥 [StateSync] Состояние применено: ` +
    `board=${board.size} тайлов, ` +
    `players=${gameState.players.length}, ` +
    `phase=${gameState.phase}, ` +
    `drawnTile=${gameState.drawnTile?.id ?? 'null'}`
  );
  return true;
}
