/** Контракт Socket.IO для снимков комнаты, игровых команд и подтверждений. */
import type { MoveAction, MovePlacement } from '../game/moveActions';
// packages/shared/src/protocol/events.ts
// 🌟 Определения всех сетевых событий Client ↔ Server
// Единый источник истины для обоих сторон

import type { GameConfig } from '../game/gameConfig';
import type { PlacedTile } from '../game/types';
import type { SerializedGameState } from '../serialization/serialization';
import type { CompletedRegion } from '../game/scoring';
import type { TimeControl } from '../game/fischerClock';
import type { ScoreBreakdown } from '../game/scoreCategories';
import type { UnitCounts } from '../game/unitInventory';

// 📦 ТИПЫ ДАННЫХ

/** Настройки комнаты (задаются при создании) */
export interface RoomSettings {
  gameConfig: GameConfig;
  isPrivate: boolean;       // Приватная (по коду) или публичная
  /** Часы Фишера: основное время + инкремент за ход. Отключить нельзя (онлайн-игра). */
  timeControl: TimeControl;
  maxPlayers: number;       // Максимум игроков (2-5)
  showRegions: boolean;
  showDeadCells: boolean;
  enabledDeckView: boolean;
}

/** Информация об игроке в лобби */
export interface LobbyPlayer {
  id: string;
  name: string;
  color: string;
  isReady: boolean;
  isHost: boolean;
  isDisconnected?: boolean;
}

/** Информация о комнате для списка лобби */
export interface RoomInfo {
  id: string;
  hostName: string;
  playerCount: number;
  maxPlayers: number;
  timeControl: TimeControl;
  isPrivate: boolean;
  isPlaying: boolean;
}

// 📦 ROOM SNAPSHOT — единый снимок состояния комнаты
// Используется для reconnect и первоначальной синхронизации

/** Сетевой статус игрока (инфраструктура, не игровая логика) */
export interface PlayerNetworkStatus {
  isReady: boolean;
  isHost: boolean;
  isDisconnected: boolean;
}

/** Игрок в snapshot: профиль + игровой статус + сетевой статус */
export interface SnapshotPlayer {
  // Профиль (мета-данные)
  id: string;
  name: string;
  color: string;
  // Игровое состояние (если игра началась)
  score?: number;
  inventory?: UnitCounts;
  pointsByCategory?: ScoreBreakdown;
  // Сетевой статус
  network: PlayerNetworkStatus;
}

/** Единый снимок состояния комнаты */
export interface RoomSnapshot {
  roomId: string;
  hostId: string;
  settings: RoomSettings;
  gameStartTime: number | null;

  players: SnapshotPlayer[];

  gameState?: SerializedGameState;

  yourPlayerId: string;
  /**
   * 🔐 Секрет сессии. Отправляется ТОЛЬКО владельцу (снапшот всегда формируется
   * под конкретного viewerId) и никогда не попадает в публичные структуры
   * (LobbyPlayer, SnapshotPlayer, рассылки комнате). Нужен для lobby:reconnect.
   */
  yourSessionToken: string;
}

// ✅ ACK ХОДА

/**
 * Ответ сервера на game:commit-move (socket.io acknowledgement).
 * ok: true — ход принят (новое состояние придёт отдельным game:state-update);
 * ok: false — ход отклонён, состояние игры не изменилось.
 */
export const PROTOCOL_VERSION = 4;

export interface TurnIdentity {
  gameId: string;
  turnId: number;
}

export interface MoveCommand extends TurnIdentity {
  commandId: string;
  tile: MovePlacement;
  action: MoveAction;
}

export type GameEndReason = 'completed' | 'abandoned' | 'forfeit';

export type GamePresentation =
  | { kind: 'move'; playerId: string; placedTile: PlacedTile; regions: CompletedRegion[] }
  | { kind: 'final'; reason: GameEndReason; regions: CompletedRegion[] };

export type MoveAck =
  | { ok: true; revision: number }
  | { ok: false; code: string };

export const REACTION_MS = 3000;
export const REACTIONS = ['👍', '👏', '😂', '😮', '😢', '😡', '🤔', '❤️'] as const;
export type Reaction = typeof REACTIONS[number];
export type PlayerReaction = { roomId: string; playerId: string; face: Reaction };

export function isReaction(value: unknown): value is Reaction {
  return REACTIONS.some(face => value === face);
}

// 📤 CLIENT → SERVER (исходящие события)

  'push:config': (ack: (key: string | null) => void) => void;
  'push:presence': (foreground: boolean) => void;
  'push:subscribe': (data: GamePushSubscription, ack: (accepted: boolean) => void) => void;
  'push:unsubscribe': (endpoint: string, ack: () => void) => void;
export interface ClientToServerEvents {
  'game:reaction': (face: Reaction) => void;
  'lobby:create-room': (data: {
    playerName: string;
    settings: RoomSettings;
    preferredColor?: string;
  }) => void;

  'lobby:join-room': (data: {
    roomId: string;
    playerName: string;
    preferredColor?: string;
  }) => void;

  'lobby:reconnect': (data: {
    playerId: string;
    roomId: string;
    sessionToken: string;
  }) => void;

  'lobby:leave-room': () => void;

  /** Подписаться на live-обновления списка публичных комнат (сервер сразу пришлёт текущий список) */
  'lobby:subscribe-rooms': () => void;
  /** Отписаться от обновлений списка */
  'lobby:unsubscribe-rooms': () => void;
  /** Разовый запрос списка (кнопка «Обновить») */
  'lobby:list-rooms': () => void;

  'lobby:set-ready': (ready: boolean) => void;
  'lobby:set-game-config': (config: GameConfig) => void;
  'lobby:kick-player': (data: { playerId: string }) => void;
  'lobby:start-game': () => void;  // Только хост

  'game:commit-move': (data: MoveCommand, ack?: (result: MoveAck) => void) => void;

  /** Запросить актуальное состояние игры (если клиент подозревает рассинхрон) */
  'game:request-sync': () => void;

  /**
   * «Я на месте»: клиент шлёт при любом действии игрока (движение мыши, клавиши, касания)
   * во время своего хода, не чаще раза в пару секунд. Без активности ход пропускается (AFK).
   */
  'game:activity': () => void;

  /** Замер задержки: сервер сразу вызывает ack */
  'net:protocol': (ack: (version: number) => void) => void;
  'net:ping': (ack: () => void) => void;


  'session:check-active': (data: {
    playerId: string;
    sessionToken: string;
  }) => void;

}
export const gamePushKinds = ['turn', 'time', 'start', 'finish', 'ready'] as const;
export type GamePushKind = typeof gamePushKinds[number];
export interface GamePushSubscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  events: GamePushKind[];
  language: 'ru' | 'en';
}


// 📥 SERVER → CLIENT (входящие события)

export interface ServerToClientEvents {
  'game:reaction': (event: PlayerReaction) => void;
  'lobby:room-created': (data: {
    roomId: string;
    playerId: string;
  }) => void;

  'lobby:room-joined': (data: {
    // 🌟 Единый снапшот вместо фрагментарных полей
    snapshot: RoomSnapshot;
  }) => void;

  'lobby:reconnect-success': (data: {
    // единый snapshot вместо фрагментарных полей
    snapshot: RoomSnapshot;
  }) => void;

  'lobby:reconnect-failed': (data: { code: string } | { reason: string }) => void;

  'lobby:player-joined': (player: LobbyPlayer) => void;
  /**
   * Игрок покинул лобби. newHostId — если вместе с ним сменился хост.
   * reason: timeout — игрок потерял соединение и не вернулся за 15 секунд.
   */
  'lobby:player-left': (data: { playerId: string; newHostId?: string; reason?: 'timeout' }) => void;
  'lobby:player-ready': (data: { playerId: string; isReady: boolean }) => void;
  'lobby:game-config-changed': (data: { roomId: string; config: GameConfig }) => void;
  'lobby:room-list': (rooms: RoomInfo[]) => void;
  'lobby:player-disconnected': (data: { playerId: string }) => void;
  'lobby:player-reconnected': (data: { playerId: string }) => void;
  'lobby:player-kicked': (data: { playerId: string }) => void;
  'lobby:kicked': () => void;

  'game:started': (data: {
    // 🌟 Единый снапшот вместо фрагментарных полей
    snapshot: RoomSnapshot;
  }) => void;

  'game:state-update': (data: {
    roomId: string;
    gameState: SerializedGameState;
    presentation?: GamePresentation;
    resync?: true;
  }) => void;

  /**
   * Ход пропущен сервером (тайл из руки выбрасывается).
   * absent — игрок отключён, afk — игрок на связи, но бездействует.
   * (Закончившееся время на часах — не пропуск хода: игрок становится зрителем, см. game:player-abandoned.)
   * missedTurns / maxMissedTurns — сколько ходов подряд пропущено игроком
   * (по достижении максимума он считается покинувшим игру).
   */
  'game:turn-skipped': (data: {
    gameId: string;
    playerId: string;
    reason: 'absent' | 'afk';
    missedTurns: number;
    maxMissedTurns: number;
  }) => void;

  /**
   * Игрок выбыл из игры: left — вышел сам, missed-turns — пропустил слишком много ходов
   * подряд (офлайн или по бездействию), timeout — у него закончилось время на часах:
   * играть дальше он не может и остаётся зрителем (может вернуться и наблюдать).
   * Его ходы больше не ждут, он пропускается в очереди; очки и миплы на доске сохраняются.
   */
  'game:player-abandoned': (data: {
    gameId: string;
    playerId: string;
    reason: 'left' | 'missed-turns' | 'timeout';
  }) => void;

  /**
   * Состояние шахматных часов (шлётся раз в секунду во время хода, а также в начале
   * и в конце хода). banksMs — остаток банка каждого игрока в миллисекундах НА МОМЕНТ
   * отправки; у активного игрока банк продолжает тикать — клиент досчитывает сам
   * от момента получения (не полагаясь на синхронность часов клиента и сервера).
   */
  'game:timer-update': (data: TurnIdentity & {
    revision: number;
    banksMs: Record<string, number>;
    /** Чьи часы идут сейчас; null — часы остановлены (пауза между ходами) */
    activePlayerId: string | null;
  }) => void;

  /** Предупреждение лично игроку: бездействует, ход скоро будет пропущен */
  'game:afk-warning': (data: TurnIdentity & {
    secondsLeft: number;
  }) => void;

  // code — один из ErrorCode (см. errors.ts)
  'error': (data: {
    code: string;
    detail?: string;
  }) => void;

  'session:active-games': (data: {
    game: {
      roomId: string;
      playerName: string;
      playerColor: string;
      isHost: boolean;
      gameStarted: boolean;
      playerCount: number;
    } | null;
  }) => void;
}
