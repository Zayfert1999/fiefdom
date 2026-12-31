/** Регрессии пространственных границ камеры на пустой доске и у края мира. */
import { expect, it } from 'vitest';
import { TILE_SIZE, WORLD_BOUNDS } from '@fiefdom/shared/game/constants';
import { getBundle } from '@/assets/tileGeometry';
import { decorBounds, junctionModelScale } from '@/geometry/tile/decorBounds';
import { tileHeight, boardBounds, ground, panningBounds, tileBounds, world } from './cameraBounds';

it('использует стартовую клетку для пустой доски', () => {
  expect(boardBounds(new Map())).toEqual({ bounds: ground, last: undefined });
  expect(tileBounds(1, -2).minZ).toBe(-2.5 * TILE_SIZE);
});

it('включает доступную клетку и ограничивает панораму координатами мира', () => {
  const limits = panningBounds(ground, new Set([WORLD_BOUNDS.maxX + ',0', 'invalid']));
  expect(limits.maxX).toBe(world.maxX);
  expect(limits.minX).toBe(-2.5 * TILE_SIZE);
});

it.each(['tile_FRRR', 'tile_RRRR'])('камера учитывает высоту декора %s до загрузки GLB', template => {
  const seed = 'camera-decor';
  const site = getBundle(template, seed)?.mesh.modelSites?.[0];
  if (!site || site.kind === 'garden' || site.kind === 'monastery') throw new Error('Нет декора перекрёстка');
  expect(tileHeight(template, seed)).toBeGreaterThanOrEqual(
    site.y + decorBounds[site.kind].max[1] * junctionModelScale(site.kind, site.size));
});
