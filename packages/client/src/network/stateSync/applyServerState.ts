// packages/client/src/network/stateSync/applyServerState.ts
// Применение серверного снимка и подготовка показа новых ходов соперников.
// Используется в gameHandlers при получении game:started / game:state-update.

import { useGameStore } from '@/state/useGameStore';
import { restoreGameContent } from '@fiefdom/shared/content/resolveGameContent';
import type { ResolvedGameContent } from '@fiefdom/shared/content/types';
import { toast } from '@/state/useToastStore';
import { RegionManager } from '@fiefdom/shared/game/regionManager';
import type { GamePresentation } from '@fiefdom/shared/protocol/events';
import type { PlacedTile } from '@fiefdom/shared/game/types';
import type { SerializedGameState } from '@fiefdom/shared/serialization/serialization';
import type { GamePhase } from '@/state/types';
import { netLog } from '@/network/netLog';

/** Применяет полный серверный снимок. Результат хода содержит данные только для показа. */
export function applyServerState(
  gameState: SerializedGameState,
  presentation?: GamePresentation,
  preservePlacement = false
): boolean {
  const currentState = useGameStore.getState();
  let content: ResolvedGameContent;
  try {
    const previous = currentState.content;
    const reuseContent = previous && currentState.serverVersion?.gameId === gameState.gameId &&
      previous.expansions.length === gameState.expansions.length &&
      previous.expansions.every((ref, i) => ref.id === gameState.expansions[i].id && ref.version === gameState.expansions[i].version);
    content = reuseContent ? previous : restoreGameContent(gameState.expansions);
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

  const placed = presentation?.kind === 'move' ? presentation.placedTile : null;
  const placementAnimation = presentation
    ? placed && presentation.kind === 'move' && presentation.playerId !== currentState.playerId
      ? { tile: placed, meeple: placed.meeple ?? null, startTime: Date.now() }
      : currentState.placementAnimation
    : preservePlacement ? currentState.placementAnimation : null;
  const phase: GamePhase = gameState.phase === 'playing'
    ? gameState.drawnTile ? 'placeTile' : gameState.turnOpen ? 'startTurn' : 'endTurn'
    : presentation?.kind === 'final' ? 'endTurn' : gameState.phase;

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
    phase,
    serverVersion: { gameId: gameState.gameId, turnId: gameState.turnId, revision: gameState.revision },
    clockSnapshot: gameState.clock ? { ...gameState.clock, receivedAt: Date.now() } : null,
    timedOutPlayerIds: gameState.timedOutPlayerIds,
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

  if (presentation) {
    currentState.enqueueScoreAnimations(presentation.regions, presentation.kind === 'final', !!placed?.meeple);
  }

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
