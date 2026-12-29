// Игровой цикл комнаты управляет очередью, часами и паузой после принятого хода.

import { getPlacedUnits } from '@fiefdom/shared/game/placedUnits';
import { resolutionDurationMs } from '@fiefdom/shared/game/animationTiming';
import type { ClockState } from '@fiefdom/shared/serialization/serialization';
import type { GameEndReason, MoveAck, MoveCommand, RoomSettings } from '@fiefdom/shared/protocol/events';
import type { PlayerConnection } from '../state/PlayerConnection';
import type { ServerGameState } from '../state/ServerGameState';
import { FischerClock, normalizeTimeControl } from '@fiefdom/shared/game/fischerClock';
import type { RoomBroadcaster } from './RoomBroadcaster';
import type { RoomNotifications } from './RoomNotifications';
import { generateGameSeed } from '@fiefdom/shared/prng/seedRandom';
import { logger } from '../utils/logger';

/** Период публикации часов и проверки истечения банка. */
const TICK_MS = 1000;

/**
 * 🌟 Управляет игровым циклом:
 * - Старт игры
 * - Начало хода и таймер
 * - Обработка ходов
 * - Переход между ходами
 * - Конец игры
 */
export class RoomGameLoop {
    /** Часы Фишера (создаются в initializeGame) */
    private clock: FischerClock | null = null;
    private ticker: ReturnType<typeof setInterval> | null = null;

    // 🌟 Отложенные шаги (пауза на мипла, анимации регионов, финал).
    // Хранятся, чтобы dispose() мог их отменить: иначе после удаления комнаты
    // они продолжили бы двигать игру «в пустоту» и запускать таймеры.
    private pendingTimeouts = new Set<ReturnType<typeof setTimeout>>();
    private disposed = false;

    /** Игра уже завершена (защита от повторного endGame) */
    private ended = false;
    /** Квитанции последних принятых команд действуют даже после передачи хода. */
    private acceptedMoves = new Map<string, {
        payload: string;
        ack: Extract<MoveAck, { ok: true }>;
    }>();
    private presentationTimer: ReturnType<typeof setTimeout> | null = null;

    constructor(
        private players: Map<string, PlayerConnection>,
        private gameState: ServerGameState,
        private broadcaster: RoomBroadcaster,
        private settings: RoomSettings,
        private notifications?: RoomNotifications
    ) { }

    /** setTimeout с учётом dispose(): после освобождения комнаты колбэк не вызывается */
    private schedule(fn: () => void, delayMs: number): ReturnType<typeof setTimeout> {
        const id = setTimeout(() => {
            this.pendingTimeouts.delete(id);
            if (this.disposed) return;
            fn();
        }, delayMs);
        this.pendingTimeouts.add(id);
        return id;
    }

    private cancel(id: ReturnType<typeof setTimeout>): void {
        clearTimeout(id);
        this.pendingTimeouts.delete(id);
    }

    /** Пауза только при отсутствии всех активных участников, независимо от видимости вкладки. */
    private shouldRunClock(): boolean {
        return [...this.players.values()].some(player =>
            !player.isDisconnected && !this.gameState.isPlayerLeft(player.id));
    }

    /** Room сообщает, что кто-то отключился или вернулся */
    onConnectionChanged(): void {
        if (!this.isTurnInProgress() || !this.clock) return;
        const now = Date.now();
        if (!this.shouldRunClock()) {
            this.clock.stop(now);
            if (this.clock.isFlagged(this.gameState.currentPlayer.id, now)) {
                this.endCurrentPlayerTurn('timeout');
                return;
            }
        } else if (this.clock.activePlayerId === null) {
            this.clock.start(this.gameState.currentPlayer.id, now);
        }
        this.broadcastClocks(now);
    }

    // 🕐 ЧАСЫ ФИШЕРА

    getClockSnapshot(now = Date.now()): ClockState | null {
        return this.clock ? { banksMs: this.clock.snapshot(now), activePlayerId: this.clock.activePlayerId } : null;
    }

    private broadcastClocks(now = Date.now()): void {
        const clock = this.getClockSnapshot(now);
        const { gameId, turnId, revision } = this.gameState;
        if (clock) this.broadcaster.broadcast('game:timer-update', { gameId, turnId, revision, ...clock });
    }

    private startTicker(): void {
        this.stopTicker();
        this.ticker = setInterval(() => this.tick(), TICK_MS);
    }

    private stopTicker(): void {
        if (this.ticker !== null) {
            clearInterval(this.ticker);
            this.ticker = null;
        }
    }

    /** Окно хода открыто: тайл выдан, ход ещё не сыгран */
    private isTurnInProgress(): boolean {
        const gs = this.gameState;
        return !this.disposed && !this.ended && gs.phase === 'playing' && !!gs.drawnTile;
    }

    /** Раз в секунду: публикуем часы, проверяем истечение банка */
    private tick(): void {
        if (!this.isTurnInProgress() || !this.clock) {
            this.stopTicker();
            return;
        }

        // Отключение отдельного игрока не останавливает его банк.
        const now = Date.now();
        if (!this.shouldRunClock()) {
            this.clock.stop(now);
            return;
        }
        // Кто-то вернулся после паузы — продолжаем с того же места
        if (this.clock.activePlayerId === null) {
            this.clock.start(this.gameState.currentPlayer.id, now);
        }

        const playerId = this.gameState.currentPlayer.id;
        this.broadcastClocks(now);

        // Время на часах закончилось
        if (this.clock.isFlagged(playerId, now)) {
            this.endCurrentPlayerTurn('timeout');
            return;
        }
        const remaining = this.clock.remainingMs(playerId, now);
        if (remaining > 0 && remaining <= 30_000) {
            this.notifications?.send(playerId, 'time', `${this.gameState.gameId}:${this.gameState.turnId}`, Math.ceil(remaining / 1000));
        }
    }

    // 🚀 СТАРТ ИГРЫ

    /**
       * 🌟 Инициализация игры БЕЗ начала первого хода.
       * Создаёт колоду, раскладывает стартовый тайл, устанавливает gameStartTime.
       * Вызывается ПЕРЕД рассылкой game:started.
       */
    initializeGame(): void {
        const seed = generateGameSeed();
        const playerProfiles = Array.from(this.players.values()).map(c => c.player);

        this.gameState.initialize(playerProfiles, this.settings.gameConfig, seed);
        this.gameState.gameStartTime = Date.now();

        // 🕐 У каждого игрока — свой банк времени на всю партию (+ инкремент после каждого хода)
        this.clock = new FischerClock(
            playerProfiles.map(p => p.id),
            normalizeTimeControl(this.settings.timeControl)
        );
        this.acceptedMoves.clear();

        logger.info('[GameLoop]', '🎮 Игра инициализирована');
    }

    /**
     * 🌟 Начало первого хода.
     * Вызывается ПОСЛЕ рассылки game:started.
     */
    startFirstTurn(): void {
        this.beginTurn();
    }

    /**
     * Полный старт игры (для обратной совместимости).
     */
    startGame(): void {
        this.initializeGame();
        this.startFirstTurn();
    }

    // 🔄 ЦИКЛ ХОДА

    /**
     * Начало хода текущего игрока: выдача тайла + таймер.
     */
    private beginTurn(): void {
        if (this.disposed || this.ended) return;
        const gs = this.gameState;
        logger.info('[GameLoop]', `🔄 beginTurn: игрок ${gs.currentPlayer.name}`);

        const canContinue = gs.drawTile();
        if (!canContinue) {
            this.endGame();
            return;
        }

        const now = Date.now();
        // Если все активные участники отключены, банк ждёт первого возвращения.
        if (this.shouldRunClock()) this.clock?.start(gs.currentPlayer.id, now);
        this.broadcaster.broadcastState();
        this.startTicker();
        const remaining = this.clock?.remainingMs(gs.currentPlayer.id, now) ?? 0;
        this.notifications?.send(gs.currentPlayer.id, 'turn', `${gs.gameId}:${gs.turnId}`, Math.ceil(remaining / 1000));
    }

    /** Завершить открытый ход при окончательном выбывании игрока. */
    private endCurrentPlayerTurn(reason: 'timeout' | 'left'): void {
        const gs = this.gameState;
        if (!this.isTurnInProgress()) return;

        const playerId = gs.currentPlayer.id;
        this.stopTicker();
        this.clock?.stop(Date.now()); // без инкремента
        gs.discardDrawnTile();
        if (this.abandonPlayer(playerId, reason)) return;
        gs.nextTurn();
        this.beginTurn();
    }

    // 🚪 ВЫБЫТИЕ ИГРОКОВ

    /**
     * Игрок выбывает из партии.
     * @returns true, если из-за этого игра завершилась (остался один игрок)
     */
    private abandonPlayer(playerId: string, reason: 'left' | 'timeout'): boolean {
        const gs = this.gameState;
        const marked = reason === 'timeout' ? gs.markPlayerTimedOut(playerId) : gs.markPlayerLeft(playerId);
        if (!marked) return false;

        logger.warn('[GameLoop]', `🚪 Игрок ${playerId} выбыл из игры (${reason})`);
        this.broadcaster.broadcast('game:player-abandoned', { gameId: gs.gameId, playerId, reason });

        // Остался один (или никого) — играть не с кем: подводим итоги
        if (gs.activePlayerCount < 2 && gs.phase === 'playing') {
            logger.warn('[GameLoop]', `🏳️ В игре остался ${gs.activePlayerCount} игрок → досрочное завершение`);
            this.endGame('forfeit');
            return true;
        }
        return false;
    }

    /**
     * Игрок явно вышел из игры (кнопка «Выйти»).
     * Если сейчас его ход — завершаем его сразу, без ожидания;
     * иначе просто помечаем выбывшим: очередь сама его пропустит.
     */
    onPlayerLeft(playerId: string): void {
        const gs = this.gameState;
        if (this.disposed || this.ended || gs.phase !== 'playing') return;

        if (gs.currentPlayer.id === playerId && gs.drawnTile) {
            this.endCurrentPlayerTurn('left');
            return;
        }
        this.abandonPlayer(playerId, 'left');
    }

    /** Покинул ли игрок партию добровольно. Зрители из-за времени — нет */
    isPlayerAbandoned(playerId: string): boolean {
        // Зритель из-за времени «покинувшим» не считается: он может вернуться и наблюдать
        return this.gameState.isPlayerLeft(playerId) && !this.gameState.isPlayerTimedOut(playerId);
    }

    /**
     * Переход к следующему ходу.
     * Вызывается после обработки хода или таймаута.
     */
    private proceedToNextTurn(): void {
        const gs = this.gameState;
        // Игра могла закончиться за время паузы (например, все остальные вышли)
        if (this.disposed || this.ended || gs.phase !== 'playing') return;

        // Проверяем конец игры
        if (gs.deck.length === 0) {
            logger.info('[GameLoop]', `🏁 Колода пуста → конец игры`);
            this.endGame();
            return;
        }

        gs.nextTurn();
        this.beginTurn();
    }

    // 🎴 ОБРАБОТКА ХОДА

    handleCommitMove(playerId: string, command: MoveCommand, receivedAt: number): MoveAck {
        const gs = this.gameState;
        const reject = (code: string): MoveAck => ({ ok: false, code });
        if (command.gameId !== gs.gameId) return reject('STALE_TURN');
        const { turnId, commandId, tile, action } = command;
        const key = JSON.stringify([playerId, commandId]);
        // Фиксированный порядок полей позволяет сравнивать смысл команды при повторе,
        // в том числе когда клиент прислал свойства JSON в другом порядке.
        const target = action.type === 'placeUnit' ? [action.unitType, action.featureId]
            : action.type === 'recallUnit' ? [action.tileKey, action.unitId] : [];
        const payload = JSON.stringify([turnId, tile.x, tile.y, tile.rotation, action.type, ...target]);
        const earlier = this.acceptedMoves.get(key);
        if (earlier) return earlier.payload === payload ? earlier.ack : reject('COMMAND_CONFLICT');
        if (this.disposed || this.ended || gs.phase !== 'playing') return reject('GAME_NOT_STARTED');
        if (playerId !== gs.currentPlayer.id) return reject('NOT_YOUR_TURN');
        if (command.turnId !== gs.turnId || !gs.drawnTile) return reject('STALE_TURN');
        if (this.clock?.isFlagged(playerId, receivedAt)) {
            this.endCurrentPlayerTurn('timeout');
            return reject('TURN_EXPIRED');
        }

        const result = gs.commitMove(playerId, tile, action);
        if (!result.ok) return reject(result.error);

        this.stopTicker();
        this.clock?.commit(receivedAt);
        this.broadcaster.broadcastState({
            kind: 'move', playerId, placedTile: result.placedTile, regions: result.regions,
        });
        const ack = { ok: true, revision: gs.revision } as const;
        this.acceptedMoves.set(key, { payload, ack });
        if (this.acceptedMoves.size > 32) {
            const oldest = this.acceptedMoves.keys().next();
            if (!oldest.done) this.acceptedMoves.delete(oldest.value);
        }

        if (gs.deck.length === 0) {
            this.endGame();
        } else {
            const delay = resolutionDurationMs({
                unitPlaced: getPlacedUnits(result.placedTile).length > 0, regions: result.regions,
            });
            if (delay > 0) {
                this.presentationTimer = this.schedule(() => {
                    this.presentationTimer = null;
                    this.proceedToNextTurn();
                }, delay);
            } else {
                this.proceedToNextTurn();
            }
        }
        return ack;
    }

    private endGame(reason: GameEndReason = 'completed'): void {
        if (this.ended) return;
        this.ended = true;
        this.stopTicker();
        this.clock?.stop(Date.now());
        if (this.presentationTimer !== null) {
            this.cancel(this.presentationTimer);
            this.presentationTimer = null;
        }
        const regions = this.gameState.finalizeGame();
        this.gameState.drawnTile = null;
        this.gameState.phase = 'gameOver';
        this.broadcaster.broadcastState({ kind: 'final', reason, regions });
        const players = this.gameState.players;
        for (const player of players) {
            const place = reason === 'completed' ? 1 + players.filter(other => other.score > player.score).length : 0;
            this.notifications?.send(player.id, 'finish', this.gameState.gameId, 0, place);
        }
    }

    // 🧹 ОЧИСТКА

    /**
     * Остановить таймер и освободить ресурсы.
     */
    dispose(): void {
        this.disposed = true;
        this.stopTicker();
        for (const id of this.pendingTimeouts) {
            clearTimeout(id);
        }
        this.pendingTimeouts.clear();
    }
}
