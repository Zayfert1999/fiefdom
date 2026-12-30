/** Проверяет границы кеша, мобильное ограничение и финальный запрос анимации. */
import { describe, expect, it, vi } from 'vitest';
import { Box3, Vector3 } from 'three';
import { coversShadowView } from './shadowCoverage';
import { createShadowInvalidation } from './shadowInvalidation';

const box = (low: number, high: number, near = -50, far = 50) =>
  new Box3(new Vector3(low, low, near), new Vector3(high, high, far));

describe('область карты теней', () => {
  const fitted = box(-155, 155, -80, 80);

  it('переиспользует покрытие с безопасным отступом, проверяя также глубину', () => {
    expect(coversShadowView(fitted, box(-71, 132), 200, 200, 20, 0.2)).toBe(true);
    expect(coversShadowView(fitted, box(-65, 136), 200, 200, 20, 0.2)).toBe(false);
    expect(coversShadowView(fitted, box(-100, 100, -81, 60), 200, 200, 20, 0.2)).toBe(false);
  });

  it('сжимает карту только при достаточном уменьшении видимой области', () => {
    expect(coversShadowView(fitted, box(-81, 81), 200, 200, 20, 0.2)).toBe(true);
    expect(coversShadowView(fitted, box(-79, 79), 200, 200, 20, 0.2)).toBe(false);
    expect(coversShadowView(fitted, box(-79, 79), 158, 158, 0, 0.2)).toBe(true);
  });
});

it('объединяет запросы, сохраняет отложенное обновление и приоритет финального кадра', () => {
  const wake = vi.fn();
  const queue = createShadowInvalidation(wake);
  queue.invalidate('geometry');
  queue.didRender('geometry', 0, 1024);
  queue.invalidate('animation', false);
  expect(queue.next(10, 66)).toBeUndefined();
  expect(queue.next(66, 66)).toBe('animation');
  queue.invalidate('animation end');
  queue.invalidate('animation', false);
  expect(queue.next(11, 66)).toBe('animation end');
  queue.didRender('animation end', 20, 1024);
  expect(queue.next(100, 66)).toBeUndefined();
  expect(queue.read(1200)).toEqual({
    size: 1024, updates: 2, requests: 4, updatesPerSecond: 0, lastReason: 'animation end', lastRequest: 'animation',
  });
});
