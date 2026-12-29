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

// 🕳️ ПОЛИТИКА ДЛЯ ОТСУТСТВУЮЩИХ ИГРОКОВ

/**
 * Сколько ждём отключённого игрока, чей сейчас ход (перезагрузка страницы,
 * кратковременный обрыв). Не вернулся — ход пропускается, а тайл из его руки
 * выбрасывается. Действует и при выключенном таймере хода, иначе игра
 * зависала бы навсегда.
 */
const ABSENT_GRACE_MS = 20_000;

/**
 * Сколько ходов ПОДРЯД игрок может пропустить (офлайн, по бездействию или по времени).
 * Достиг лимита — считается покинувшим игру: в очереди ходов он автоматически
 * пропускается (без ожидания и без таймера), вернуться в партию уже нельзя.
 * Удачный ход обнуляет счётчик.
 */
export const MAX_MISSED_TURNS = 3;

// 💤 AFK: ИГРОК НА СВЯЗИ, НО НЕ ХОДИТ
// Банк времени по Фишеру (например, 10 минут) — это время на ВСЮ партию. Если ждать,
// пока AFK-игрок сожжёт банк целиком, остальные простоят до 10 минут. Поэтому на ход
// действует ещё и лимит бездействия: клиент шлёт `game:activity` при любом действии
// игрока (мышь, клавиши, касания); нет активности — ход пропускается задолго до
// конца банка. Тратить банк на размышления это не мешает: пока игрок что-то
// делает, лимит не срабатывает, ограничивают только часы.

/** Сколько можно ничего не делать в свой ход */
const IDLE_LIMIT_MS = 60_000;
/** То же для игрока, который уже пропустил ход (подозрение на AFK — ждём меньше) */
const IDLE_LIMIT_AFTER_MISS_MS = 25_000;
/** За сколько до пропуска предупреждаем игрока (game:afk-warning) */
const IDLE_WARNING_MS = 15_000;
/** Период публикации часов и проверок */
const TICK_MS = 1000;

/**
 * Если ходы пропускаются столько кругов подряд (по каждому игроку), игра
 * считается брошенной и завершается подсчётом очков. Иначе при уходе всех
 * игроков тайл возвращался бы в колоду бесконечно.
 */
const MAX_SKIP_ROUNDS = 2;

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
    /** Когда игрок, чей сейчас ход, в последний раз подавал признаки жизни */
    private lastActivityAt = 0;
    private afkWarned = false;

    // 🌟 Отложенные шаги (пауза на мипла, анимации регионов, финал).
    // Хранятся, чтобы dispose() мог их отменить: иначе после удаления комнаты
    // они продолжили бы двигать игру «в пустоту» и запускать таймеры.
    private pendingTimeouts = new Set<ReturnType<typeof setTimeout>>();
    private disposed = false;

    // 🕳️ Отсутствующие игроки
    private absentTimer: ReturnType<typeof setTimeout> | null = null;
    /** Пропущенные ходы подряд среди ВСЕХ игроков (сбрасывается любым удачным ходом) */
    private consecutiveSkips = 0;
    /** Подряд пропущенные ходы каждого игрока (3 → выбывает; сбрасывается удачным ходом) */
    private missedTurns = new Map<string, number>();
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

    // 🕳️ ОТСУТСТВУЮЩИЕ ИГРОКИ

    private hasConnectedPlayers(): boolean {
        for (const conn of this.players.values()) {
            if (!conn.isDisconnected) return true;
        }
        return false;
    }

    private shouldRunClock(now: number): boolean {
        return this.hasConnectedPlayers() || [...this.players.values()].some(player => player.hasBackgroundGrace(now));
    }

    private clearAbsentTimer(): void {
        if (this.absentTimer !== null) {
            this.cancel(this.absentTimer);
            this.absentTimer = null;
        }
    }

    /**
     * Пересмотреть «сторожа»: нужно ли пропускать ход отключённого игрока.
     * Идемпотентен — повторный вызов не сдвигает уже идущий отсчёт.
     * Сторож работает только в окне хода (тайл выдан, ход ещё не сыгран),
     * и только если в комнате остался кто-то онлайн: пустую комнату
     * убирает RoomManager (cleanup), а игру ставить на «автопилот» некому.
     */
    private armAbsentWatch(): void {
        const gs = this.gameState;
        if (this.disposed || gs.phase !== 'playing' || !gs.drawnTile) {
            this.clearAbsentTimer();
            return;
        }

        const current = this.players.get(gs.currentPlayer.id);
        const shouldWatch = !!current && current.isDisconnected && this.hasConnectedPlayers();
        if (!shouldWatch) {
            this.clearAbsentTimer();
            return;
        }
        if (this.absentTimer !== null) return;

        logger.info('[GameLoop]', `⏳ Ход игрока ${current?.name} (отключён): ждём ${ABSENT_GRACE_MS / 1000}с до пропуска`);
        this.absentTimer = this.schedule(() => {
            this.absentTimer = null;
            this.skipCurrentTurn('absent');
        }, ABSENT_GRACE_MS);
    }

    /** Room сообщает, что кто-то отключился или вернулся */
    onConnectionChanged(): void {
        this.armAbsentWatch();
        if (!this.isTurnInProgress() || !this.clock) return;
        const now = Date.now();
        if (!this.shouldRunClock(now)) {
            this.clock.stop(now);
        } else if (this.clock.activePlayerId === null) {
            this.clock.start(this.gameState.currentPlayer.id, now);
            this.lastActivityAt = now;
            this.afkWarned = false;
        }
        this.broadcastClocks(now);
    }

    // 🕐 ЧАСЫ И AFK-КОНТРОЛЬ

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

    /** Раз в секунду: публикуем часы, проверяем «упал флажок» и бездействие */
    private tick(): void {
        if (!this.isTurnInProgress() || !this.clock) {
            this.stopTicker();
            return;
        }

        // Пока действует окно восстановления фонового игрока, банк остаётся авторитетным.
        const now = Date.now();
        if (!this.shouldRunClock(now)) {
            this.clock.stop(now);
            return;
        }
        // Кто-то вернулся после паузы — продолжаем с того же места
        if (this.clock.activePlayerId === null) {
            this.clock.start(this.gameState.currentPlayer.id, Date.now());
            this.lastActivityAt = Date.now();
        }

        const playerId = this.gameState.currentPlayer.id;
        this.broadcastClocks(now);

        // 1) Время на часах закончилось
        if (this.clock.isFlagged(playerId, now)) {
            this.skipCurrentTurn('timeout');
            return;
        }
        const remaining = this.clock.remainingMs(playerId, now);
        if (remaining > 0 && remaining <= 30_000) {
            this.notifications?.send(playerId, 'time', `${this.gameState.gameId}:${this.gameState.turnId}`, Math.ceil(remaining / 1000));
        }

        // 2) Бездействие (только для игроков на связи: отключённых обрабатывает сторож absent)
        const conn = this.players.get(playerId);
        if (!conn || conn.isDisconnected) return;

        const idleLimit = (this.missedTurns.get(playerId) ?? 0) > 0
            ? IDLE_LIMIT_AFTER_MISS_MS
            : IDLE_LIMIT_MS;
        const idleMs = now - this.lastActivityAt;

        if (idleMs >= idleLimit) {
            this.skipCurrentTurn('afk');
            return;
        }
        const leftMs = idleLimit - idleMs;
        if (leftMs <= IDLE_WARNING_MS && !this.afkWarned) {
            this.afkWarned = true;
            conn.emit('game:afk-warning', {
                gameId: this.gameState.gameId, turnId: this.gameState.turnId, secondsLeft: Math.ceil(leftMs / 1000),
            });
        }
    }

    /**
     * Игрок подал признак жизни (game:activity, ход, запрос синхронизации).
     * Учитывается только для игрока, чей сейчас ход.
     */
    noteActivity(playerId: string): void {
        if (!this.isTurnInProgress() || this.gameState.currentPlayer.id !== playerId) return;
        this.lastActivityAt = Date.now();
        this.afkWarned = false;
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
        this.missedTurns.clear();
        this.consecutiveSkips = 0;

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
        // Если все отключены и окно восстановления истекло, банк ждёт первого возвращения.
        if (this.shouldRunClock(now)) this.clock?.start(gs.currentPlayer.id, now);
        this.lastActivityAt = now;
        this.afkWarned = false;
        this.broadcaster.broadcastState();
        this.startTicker();
        const remaining = this.clock?.remainingMs(gs.currentPlayer.id, now) ?? 0;
        this.notifications?.send(gs.currentPlayer.id, 'turn', `${gs.gameId}:${gs.turnId}`, Math.ceil(remaining / 1000));

        // Если ходит отключённый игрок — запускаем отсчёт до автопропуска
        this.armAbsentWatch();
    }

    /**
     * ⏭️ Пропуск хода сервером. Тайл из руки выбрасывается.
     *  - timeout — на часах Фишера закончилось время: игрок становится зрителем;
     *  - afk     — игрок на связи, но бездействует (см. IDLE_LIMIT_MS);
     *  - absent  — игрок отключён и не вернулся за ABSENT_GRACE_MS;
     *  - left    — игрок вышел из игры прямо в свой ход (без ожидания и без таймера).
     *
     * Пропуски `afk` и `absent` засчитываются как «пропущенный ход»: MAX_MISSED_TURNS таких
     * ходов подряд — и игрок выбывает из партии. Инкремент за пропущенный ход НЕ начисляется.
     */
    private skipCurrentTurn(reason: 'timeout' | 'afk' | 'absent' | 'left'): void {
        const gs = this.gameState;
        // Защита от гонок: ход уже сыгран (идёт пауза после commit) или игра окончена
        if (this.disposed || this.ended || gs.phase !== 'playing' || !gs.drawnTile) return;

        const skipped = gs.currentPlayer;
        logger.warn('[GameLoop]', `Игрок ${skipped.name} → пропуск хода (${reason})`);

        // Один из механизмов (часы/AFK/сторож) сработал — остальные больше не нужны
        this.stopTicker();
        this.clearAbsentTimer();
        this.clock?.stop(Date.now()); // без инкремента

        let missedTurns = 0;
        if (reason === 'afk' || reason === 'absent') {
            const protectedSeat = reason === 'absent' && this.players.get(skipped.id)?.hasBackgroundGrace();
            missedTurns = (this.missedTurns.get(skipped.id) ?? 0) + (protectedSeat ? 0 : 1);
            this.missedTurns.set(skipped.id, missedTurns);

            this.consecutiveSkips += 1;
            // 🌟 Сообщаем всем, чей ход пропущен (клиенты покажут toast)
            this.broadcaster.broadcast('game:turn-skipped', {
                gameId: gs.gameId,
                playerId: skipped.id,
                reason,
                missedTurns,
                maxMissedTurns: MAX_MISSED_TURNS,
            });
        }

        // Выбрасываем тайл и передаём ход (выбывшие игроки в очереди пропускаются)
        gs.skipTurn();

        // Выбытие игрока: сам вышел или исчерпал лимит пропусков
        let ended = false;
        if (reason === 'left') {
            ended = this.abandonPlayer(skipped.id, 'left');
        } else if (reason === 'timeout') {
            // ⏰ Время на часах вышло — играть дальше нельзя, игрок становится зрителем
            ended = this.abandonPlayer(skipped.id, 'timeout');
        } else if (missedTurns >= MAX_MISSED_TURNS) {
            ended = this.abandonPlayer(skipped.id, 'missed-turns');
        }
        if (ended) return;

        // Все оставшиеся игроки пропускают ход несколько кругов подряд → игра брошена
        if (this.consecutiveSkips >= Math.max(gs.activePlayerCount * MAX_SKIP_ROUNDS, 4)) {
            logger.warn('[GameLoop]', `🏳️ ${this.consecutiveSkips} пропусков подряд → игра завершена досрочно`);
            this.endGame('abandoned');
            return;
        }

        this.beginTurn();
    }

    // 🚪 ВЫБЫТИЕ ИГРОКОВ

    /**
     * Игрок выбывает из партии.
     * @returns true, если из-за этого игра завершилась (остался один игрок)
     */
    private abandonPlayer(playerId: string, reason: 'left' | 'missed-turns' | 'timeout'): boolean {
        const gs = this.gameState;
        const marked = reason === 'timeout' ? gs.markPlayerTimedOut(playerId) : gs.markPlayerLeft(playerId);
        if (!marked) return false;

        logger.warn('[GameLoop]', `🚪 Игрок ${playerId} выбыл из игры (${reason})`);
        this.missedTurns.delete(playerId);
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
     * Если сейчас его ход — пропускаем его сразу, без ожидания и без таймера;
     * иначе просто помечаем выбывшим: очередь сама его пропустит.
     */
    onPlayerLeft(playerId: string): void {
        const gs = this.gameState;
        if (this.disposed || this.ended || gs.phase !== 'playing') return;

        if (gs.currentPlayer.id === playerId && gs.drawnTile) {
            this.skipCurrentTurn('left');
            return;
        }
        this.abandonPlayer(playerId, 'left');
    }

    /** Покинул ли игрок партию (вышел / пропустил 3 хода). Зрители из-за времени — нет */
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
            this.skipCurrentTurn('timeout');
            return reject('TURN_EXPIRED');
        }

        const result = gs.commitMove(playerId, tile, action);
        if (!result.ok) return reject(result.error);

        this.stopTicker();
        this.clearAbsentTimer();
        this.clock?.commit(receivedAt);
        this.missedTurns.delete(playerId);
        this.consecutiveSkips = 0;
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
        this.clearAbsentTimer();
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
        this.absentTimer = null;
        for (const id of this.pendingTimeouts) {
            clearTimeout(id);
        }
        this.pendingTimeouts.clear();
    }
}
