// packages/shared/src/protocol/schemas.ts
// 🌟 Zod-схемы для runtime-валидации входящих данных
// Сервер использует их для проверки клиентских запросов

import { z } from 'zod';
import { resolveGameContent } from '../content/resolveGameContent';
import { TIME_CONTROL_LIMITS } from '../game/fischerClock';
import { WORLD_BOUNDS } from '../game/constants';

// ============================================
// 🏠 Лобби
// ============================================

const gameConfigSchema = z.strictObject({
  expansions: z.array(z.string().min(1)),
}).superRefine((config, ctx) => {
  try {
    resolveGameContent(config);
  } catch (error) {
    ctx.addIssue({
      code: 'custom',
      path: ['expansions'],
      message: error instanceof Error ? error.message : String(error),
    });
  }
});

export const CreateRoomSchema = z.object({
  playerName: z.string().min(1).max(20),
  settings: z.object({
    gameConfig: gameConfigSchema,
    isPrivate: z.boolean(),
    // 🕐 Часы Фишера. Таймер обязателен (отключить нельзя) — границы совпадают
    // с TIME_CONTROL_LIMITS, по которым настроены слайдеры в интерфейсе
    timeControl: z.object({
      baseSeconds: z.number().int().min(TIME_CONTROL_LIMITS.baseSeconds.min).max(TIME_CONTROL_LIMITS.baseSeconds.max),
      incrementSeconds: z.number().int().min(TIME_CONTROL_LIMITS.incrementSeconds.min).max(TIME_CONTROL_LIMITS.incrementSeconds.max),
    }),
    maxPlayers: z.number().int().min(2).max(5),
    showRegions: z.boolean().default(true),
    showDeadCells: z.boolean().default(true),
    enabledDeckView: z.boolean().default(true),
  }),
  preferredColor: z.string().optional(),
});

export const JoinRoomSchema = z.object({
  roomId: z.string().length(6),
  playerName: z.string().min(1).max(20),
  preferredColor: z.string().optional(),
});

// ============================================
// 🎮 Игра
// ============================================

export const PlaceTileSchema = z.object({
  x: z.number().int().min(WORLD_BOUNDS.minX).max(WORLD_BOUNDS.maxX),
  y: z.number().int().min(WORLD_BOUNDS.minY).max(WORLD_BOUNDS.maxY),
  rotation: z.union([
    z.literal(0),
    z.literal(90),
    z.literal(180),
    z.literal(270),
  ]),
});

export const PlaceMeepleSchema = z.object({
  featureId: z.string().min(1).max(128),
});

export const MoveCommandSchema = z.object({
  gameId: z.uuid(),
  turnId: z.number().int().positive(),
  commandId: z.string().min(1).max(64),
  tile: PlaceTileSchema,
  meeple: PlaceMeepleSchema.nullable(),
});

export const ReconnectSchema = z.object({
  roomId: z.string().length(6),
  playerId: z.string().min(1).max(64),
  sessionToken: z.string().min(1).max(128),
});

// ============================================
// 👢 Кик игрока
// ============================================
export const KickPlayerSchema = z.object({
  playerId: z.string().min(1),
});

// ============================================
// ✅ Готовность
// ============================================
export const SetReadySchema = z.boolean();

// ============================================
// 🔍 Проверка активных игр
// ============================================
export const CheckActiveSchema = z.object({
  playerId: z.string().min(1).max(64),
  sessionToken: z.string().min(1).max(128),
});

// ============================================
// 🌟 Типы, выведенные из схем (для type-safety)
// ============================================

export type CreateRoomInput = z.infer<typeof CreateRoomSchema>;
export type JoinRoomInput = z.infer<typeof JoinRoomSchema>;
export type PlaceTileInput = z.infer<typeof PlaceTileSchema>;
export type PlaceMeepleInput = z.infer<typeof PlaceMeepleSchema>;
export type ReconnectInput = z.infer<typeof ReconnectSchema>;
