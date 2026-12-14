/** Проверяем границы диагностики на малых синтетических мешах. */
import { expect, it } from 'vitest';
import { invalidTriangles, wallGap } from './seamMeshes';

it('отличает вертикальную грань от вырожденной и ловит некорректные индексы', () => {
  const positions = new Float32Array([0,0,0, 0,1,0, 0,0,1, NaN,1,1]);
  expect(invalidTriangles({ positions, indices: new Uint32Array([0,1,2, 0,1,1, 0,1,3, 0,1,4]) })).toBe(3);
});

it('видит разрыв только при наличии кладки с обеих сторон шва', () => {
  const test = (gap: number) => wallGap({
    positions: new Float32Array([-2,0,0, -2,0,2, -gap,0,1, 2,0,0, 2,0,2, gap,0,1]),
    indices: new Uint32Array([0,1,2,3,4,5]),
    groups: [{ featureId: 'wall', start: 0, count: 6, surface: 'city' }],
  }, 0, 0, 0, 2);
  expect(test(0.5)).toBe(true);
  expect(test(-0.5)).toBe(false);
});
