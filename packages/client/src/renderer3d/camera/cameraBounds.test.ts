/** Регрессии пространственных границ камеры на пустой доске и у края мира. */
import { expect, it } from 'vitest';
import { TILE_SIZE, WORLD_BOUNDS } from '@fiefdom/shared/game/constants';
import { boardBounds, ground, panningBounds, tileBounds, world } from './cameraBounds';

it('использует стартовую клетку для пустой доски', () => {
  expect(boardBounds(new Map())).toEqual({ bounds: ground, last: undefined });
  expect(tileBounds(1, -2).minZ).toBe(-2.5 * TILE_SIZE);
});

it('включает доступную клетку и ограничивает панораму координатами мира', () => {
  const limits = panningBounds(ground, new Set([WORLD_BOUNDS.maxX + ',0', 'invalid']));
  expect(limits.maxX).toBe(world.maxX);
  expect(limits.minX).toBe(-2.5 * TILE_SIZE);
});
