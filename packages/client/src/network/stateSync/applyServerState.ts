/** Применение серверного снимка и подготовка показа новых ходов соперников. */
// Используется в gameHandlers при получении game:started / game:state-update.

import { logger } from '@/utils/logger';
import { getPlacedUnits } from '@fiefdom/shared/game/placedUnits';
import { ANIMATION_TIMING } from '@fiefdom/shared/game/animationTiming';
import { useGameStore, type GameStore } from '@/state/useGameStore';
import { restoreGameContent } from '@fiefdom/shared/content/resolveGameContent';
import type { ResolvedGameContent } from '@fiefdom/shared/content/types';
import { toast } from '@/state/useToastStore';
import type { RegionManager } from '@fiefdom/shared/game/regionManager';
import type { GamePresentation } from '@fiefdom/shared/protocol/events';
import type { PlacedTile, Player } from '@fiefdom/shared/game/types';
import { restoreBoardState, deserializePlayer, type SerializedGameState } from '@fiefdom/shared/serialization/serialization';
import type { GamePhase } from '@/state/types';
import { withTileMarkerStart } from '@/state/slices/presentationSlice';


/** Применяет полный серверный снимок. Результат хода содержит данные только для показа. */
export function applyServerState(
  gameState: SerializedGameState,
  presentation?: GamePresentation,
  preservePlacement = false
): boolean {
  const currentState = useGameStore.getState();
  let content: ResolvedGameContent;
  let players: Player[];
  let board: Map<string, PlacedTile>;
  let regionManager: RegionManager;
  try {
    const previous = currentState.content;
    const reuseContent = previous && currentState.serverVersion?.gameId === gameState.gameId &&
      previous.expansions.length === gameState.expansions.length &&
      previous.expansions.every((ref, i) => ref.id === gameState.expansions[i].id && ref.version === gameState.expansions[i].version);
    content = reuseContent ? previous : restoreGameContent(gameState.expansions);
    players = gameState.players.map(player => deserializePlayer(player, content.units, content.scoreCategories));
    ({ board, regionManager } = restoreBoardState(gameState, content));
  } catch (error) {
    // Сохраняем токен сессии, чтобы совместимый клиент мог вернуться в комнату.
    // Переподключение без данных комнаты запускает обычную проверку активной сессии.
    currentState.disconnectFromServer();
    currentState.exitToLobby();
    useGameStore.setState({ isReconnectingToRoom: false });
    logger.warn('network', 'game-content-incompatible', 'Не удалось прочитать снимок партии', { error });
    const message = 'errors.incompatibleContent';
    currentState.setReconnectError(message);
    toast.error(message, { dedupeKey: 'game-content', duration: 8000 });
    currentState.connectToServer();
    return false;
  }

  // 🎨 ДЕСЕРИАЛИЗАЦИЯ ПОДСВЕТКИ ПОСЛЕДНИХ ТАЙЛОВ
  const lastPlacedTiles = new Map<string, { x: number; y: number; color: string }>(
    Object.entries(gameState.lastPlacedTiles)
  );

  const placed = presentation?.kind === 'move' ? presentation.placedTile : null;
  const now = Date.now();
  const remotePlacement = placed && presentation?.kind === 'move' && presentation.playerId !== currentState.playerId
    ? { tile: placed, units: getPlacedUnits(placed), startTime: now }
    : null;
  const placementAnimation = remotePlacement ?? (presentation || preservePlacement ? currentState.placementAnimation : null);
  const phase: GamePhase = gameState.phase === 'playing'
    ? gameState.drawnTile ? 'placeTile' : gameState.turnOpen ? 'startTurn' : 'endTurn'
    : presentation?.kind === 'final' ? 'endTurn' : gameState.phase;

  const version = currentState.serverVersion;
  const draft = currentState.moveSnapshot;
  const activePreview = draft?.previewTile ?? currentState.previewTile;
  const hand = draft?.drawnTile ?? currentState.drawnTile;
  const authoritativeBoard = draft?.board ?? currentState.board;
  // Пауза или отправленная команда переводят клиент в endTurn. Даже при прежнем
  // turnId такой снимок должен разрешить исход команды и очистить примерку.
  // В рамках открытого хода топология DSU определяется текущей доской.
  // Сравниваем с доской до примерки, чтобы не перенести черновик на изменённый снимок.
  const activePlayer = players[gameState.currentTurn];
  const keepDraft = preservePlacement && !!activePreview && !!hand && !!gameState.drawnTile &&
    phase === 'placeTile' && gameState.turnOpen && gameState.players[gameState.currentTurn]?.id === currentState.playerId &&
    currentState.playerId !== null && !gameState.timedOutPlayerIds.includes(currentState.playerId) &&
    (!gameState.clock || (gameState.clock.banksMs[currentState.playerId] ?? 0) > 0) &&
    (currentState.phase === 'placeTile' || currentState.phase === 'unitAction') &&
    (!draft || JSON.stringify(activePlayer?.inventory) === JSON.stringify(currentState.players[currentState.currentTurn]?.inventory)) &&
    version?.gameId === gameState.gameId && version.turnId === gameState.turnId &&
    hand.id === gameState.drawnTile.id && hand.geometrySeed === gameState.drawnTile.geometrySeed &&
    !presentation && board.size === authoritativeBoard.size &&
    [...board].every(([key, tile]) => JSON.stringify(tile) === JSON.stringify(authoritativeBoard.get(key)));

  const update: Partial<GameStore> = {
    content,
    deck: [],
    board: keepDraft && draft ? currentState.board : board,
    regionManager: keepDraft && draft ? currentState.regionManager : regionManager,
    players,
    currentTurn: gameState.currentTurn,
    phase: keepDraft ? currentState.phase : phase,
    serverVersion: { gameId: gameState.gameId, turnId: gameState.turnId, revision: gameState.revision },
    clockSnapshot: gameState.clock ? { ...gameState.clock, receivedAt: now } : null,
    timedOutPlayerIds: gameState.timedOutPlayerIds,
    drawnTile: keepDraft && draft ? null : gameState.drawnTile,
    totalTiles: gameState.totalTiles,
    deckCount: gameState.deckCount ?? 0,
    lastPlacedTiles,
    placementAnimation,
    // Уголки чужого тайла раскрываются после штатной фазы падения.
    ...(placed && { tileMarkerStarts: withTileMarkerStart(currentState.tileMarkerStarts, lastPlacedTiles,
      placed, remotePlacement ? now + ANIMATION_TIMING.tileBeatMs : now) }),
    previewTile: keepDraft ? currentState.previewTile : null,
    previewRegionManager: keepDraft ? currentState.previewRegionManager : null,
    moveSnapshot: keepDraft && draft ? { ...draft, players, board, regionManager } : null,
    unitActionDraft: keepDraft ? currentState.unitActionDraft : null,
  };

  if (presentation) {
    currentState.publishWithPresentation(update, {
      regions: presentation.regions, finalScoring: presentation.kind === 'final', meeplePlaced: getPlacedUnits(placed ?? undefined).length > 0,
    });
  } else if (preservePlacement) {
    useGameStore.setState(update);
  } else {
    currentState.resetScoreAnimations(update);
  }
  return true;
}
