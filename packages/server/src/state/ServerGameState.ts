// packages/server/src/state/ServerGameState.ts
// Авторитарное состояние партии. Общий инициализатор строит её состав, доску и колоду.
// Тайл в руке видит только текущий игрок, зерно колоды остаётся на сервере.

import { createHmac, randomUUID } from 'node:crypto';
import type { Player, PlayerProfile, PlacedTile, TileInstance } from '@fiefdom/shared/game/types';
import { RegionManager } from '@fiefdom/shared/game/regionManager';
import { drawPlayableTile } from '@fiefdom/shared/game/deck';
import { initializeGame } from '@fiefdom/shared/game/initializeGame';
import type { GameConfig } from '@fiefdom/shared/game/gameConfig';
import type { ResolvedGameContent } from '@fiefdom/shared/content/types';
import { finalizeRegions } from '@fiefdom/shared/game/applyRegions';
import { applyMove, type MovePlacement } from '@fiefdom/shared/game/applyMove';
import type { ClockState, SerializedGameState } from '@fiefdom/shared/serialization/serialization';
import { logger } from '../utils/logger';

export type ServerPhase = 'lobby' | 'playing' | 'gameOver';

export class ServerGameState {
  public board = new Map<string, PlacedTile>();
  public regionManager = new RegionManager();
  public players: Player[] = [];
  public deck: TileInstance[] = [];
  public totalTiles: number = 0;
  public currentTurn = 0;
  public gameId = '';
  public turnId = 0;
  public revision = 0;

  /**
   * 🚪 Игроки, выбывшие из партии (вышли сами или пропустили слишком много ходов
   * офлайн). В очереди ходов они пропускаются автоматически и без таймера,
   * но их очки и миплы на доске остаются и учитываются в финальном подсчёте.
   */
  private leftPlayerIds = new Set<string>();

  /** ⏰ Игроки, у которых закончилось время: зрители (подмножество leftPlayerIds) */
  private timedOutPlayerIds = new Set<string>();
  public drawnTile: TileInstance | null = null;
  public phase: ServerPhase = 'lobby';
  private seed = '';
  private content: ResolvedGameContent | null = null;
  public lastPlacedTiles: Record<string, { x: number; y: number; color: string }> = {};
  /** Клетка последнего поставленного тайла (явно, а не «последний в Map») */
  // 🌟 НОВОЕ: время начала игры
  public gameStartTime: number | null = null;
  // 🌟 НОВОЕ: флаг старта игры
  public get isGameStarted(): boolean {
    return this.phase !== 'lobby';
  }


  /** Инициализация новой игры */
  initialize(players: readonly PlayerProfile[], config: GameConfig, seed: string): void {
    this.seed = seed;
    this.gameId = randomUUID();
    this.turnId = 0;
    this.revision = 0;
    // HMAC сохраняет воспроизводимость геометрии и защищает зерно перемешивания.
    const initial = initializeGame({
      config,
      players,
      seed: this.seed,
      deriveGeometrySeed: instanceSeed => createHmac('sha256', this.seed).update(instanceSeed).digest('hex'),
    });
    Object.assign(this, initial);
    this.phase = 'playing';
    this.gameStartTime = null;
    this.lastPlacedTiles = {};
    this.leftPlayerIds.clear();
    this.timedOutPlayerIds.clear();
    logger.info('[GameState]', `Игра инициализирована: ${this.players.length} игроков, колода ${this.deck.length}`);
  }

  get currentPlayer(): Player {
    return this.players[this.currentTurn];
  }

  /** Выдать тайл текущему игроку. false → конец игры */
  drawTile(): boolean {
    // 🌟 ОБЩАЯ ФУНКЦИЯ ИЗ SHARED: детерминированный поиск играбельного тайла сверху колоды
    const { drawnTile, newDeck } = drawPlayableTile(this.deck, this.board);

    this.deck = newDeck;

    if (!drawnTile) {
      logger.info('[GameState]', 'Нет играбельных тайлов → конец игры');
      this.phase = 'gameOver';
      return false;
    }

    this.drawnTile = drawnTile;
    this.turnId++;
    logger.info('[GameState]', `Тайл выдан: ${drawnTile.id} игроку ${this.currentPlayer.name}`);
    return true;
  }

  /** Успешный результат Shared публикуется целиком в одном синхронном шаге. */
  commitMove(playerId: string, placement: MovePlacement, featureId: string | null) {
    if (this.phase !== 'playing') return { ok: false, error: 'GAME_NOT_STARTED' } as const;
    const result = applyMove(this, playerId, placement, featureId);
    if (!result.ok) return result;
    this.board = result.board;
    this.regionManager = result.regionManager;
    this.players = result.players;
    this.drawnTile = null;
    this.lastPlacedTiles = {
      ...this.lastPlacedTiles,
      [playerId]: { x: placement.x, y: placement.y, color: this.currentPlayer.color },
    };
    return result;
  }

  /**
   * Пропуск хода (таймаут или автопропуск).
   * 🗑️ Тайл из руки ВЫБРАСЫВАЕТСЯ (в колоду не возвращается): иначе при игроках,
   * которые не ходят, один и тот же тайл вечно ходил бы по кругу, а партия не заканчивалась.
   */
  skipTurn(): void {
    if (this.drawnTile) {
      logger.info('[GameState]', `Тайл ${this.drawnTile.id} выброшен из-за пропуска хода`);
      this.drawnTile = null;
    }
    this.nextTurn();
  }

  // ============================================
  // 🚪 ВЫБЫВШИЕ ИГРОКИ
  // ============================================

  /** Пометить игрока выбывшим. @returns false, если он уже был выбывшим / не найден */
  markPlayerLeft(playerId: string): boolean {
    if (this.leftPlayerIds.has(playerId)) return false;
    if (!this.players.some(p => p.id === playerId)) return false;
    this.leftPlayerIds.add(playerId);
    return true;
  }

  /**
   * У игрока закончилось время: играть дальше он не может — становится зрителем
   * (пропускается в очереди). Очки и миплы на доске сохраняются, место в итогах обычное.
   */
  markPlayerTimedOut(playerId: string): boolean {
    if (!this.markPlayerLeft(playerId)) return false;
    this.timedOutPlayerIds.add(playerId);
    return true;
  }

  /** Игроки, ставшие зрителями из-за времени */
  get timedOutIds(): string[] {
    return Array.from(this.timedOutPlayerIds);
  }

  /** Игрок стал зрителем из-за времени (в отличие от вышедшего: может вернуться и наблюдать) */
  isPlayerTimedOut(playerId: string): boolean {
    return this.timedOutPlayerIds.has(playerId);
  }

  isPlayerLeft(playerId: string): boolean {
    return this.leftPlayerIds.has(playerId);
  }

  /** Сколько игроков ещё участвуют в партии */
  get activePlayerCount(): number {
    return this.players.length - this.leftPlayerIds.size;
  }

  /** Применяет финальный подсчёт теми же правилами, что и локальный режим. */
  finalizeGame() {
    const result = finalizeRegions(this.board, this.regionManager, this.players);
    this.board = result.board;
    this.regionManager = result.regionManager;
    this.players = result.players;
    return result.regions;
  }

  /** Переход к следующему игроку */
  nextTurn(): void {
    // Выбывшие игроки пропускаются автоматически (без таймера и без выдачи тайла)
    for (let i = 0; i < this.players.length; i++) {
      this.currentTurn = (this.currentTurn + 1) % this.players.length;
      if (!this.leftPlayerIds.has(this.currentPlayer.id)) break;
    }
    logger.info('[GameState]', `Ход передан: ${this.currentPlayer.name}`);
  }

  /**
   * 🌟 Сериализация с учётом приватности.
   * drawnTile виден ТОЛЬКО игроку, чей сейчас ход.
   */
  serializeForPlayer(viewerId: string, common: Omit<SerializedGameState, 'drawnTile'>): SerializedGameState {
    return { ...common, drawnTile: this.currentPlayer.id === viewerId ? this.drawnTile : null };
  }

  serializePublic(clock: ClockState | null): Omit<SerializedGameState, 'drawnTile'> {
    if (!this.content) throw new Error('Партия ещё не инициализирована');
    const boardRecord: Record<string, PlacedTile> = {};
    this.board.forEach((tile, key) => { boardRecord[key] = tile; });

    return {
      gameId: this.gameId,
      turnId: this.turnId,
      revision: this.revision,
      turnOpen: this.drawnTile !== null,
      clock,
      timedOutPlayerIds: this.timedOutIds,
      board: boardRecord,
      regionManager: this.regionManager.serialize(),
      players: this.players,
      expansions: this.content.expansions.map(ref => ({ ...ref })),
      currentTurn: this.currentTurn,
      phase: this.phase,
      totalTiles: this.totalTiles,
      deckCount: this.deck.length,
      lastPlacedTiles: this.lastPlacedTiles,
    };
  }
}
