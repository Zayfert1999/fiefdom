/** Проверяет GPU-маркеры на детерминированной доске с пятью цветами. */
import { expect, test } from '@playwright/test';

test('уголки пяти игроков раскрываются на рельефе без замены GPU-ресурсов', async ({ page, isMobile }, testInfo) => {
  if (isMobile) await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/scripts/visual/scene.html');
  await page.waitForFunction(() => window.visualCheck?.ready());

  const frame = (ms, topDown, distance, showRegions) => page.evaluate(
    args => window.visualCheck.markerFrame(...args), [ms, topDown, distance, showRegions],
  );
  const capture = name => page.screenshot({ scale: 'css', path: testInfo.outputPath(name) });
  const opening = await frame(0, false, 760, true);
  expect(opening.markers).toHaveLength(5);
  expect(opening.topDown).toBe(false);
  expect(opening.markers.filter(mark => mark.opacity === 1)).toHaveLength(4);
  const halfway = await frame(65, false, 760, true);
  const focus = frame => frame.markers.find(mark => mark.key === '0,0');
  expect(focus(halfway).opacity).toBeCloseTo(0.9122);
  expect(focus(halfway).edge).toBeCloseTo(43.46875);
  expect(focus(halfway).geometry).toBe(focus(opening).geometry);
  expect(focus(halfway).material).toBe(focus(opening).material);
  await capture('reveal.png');

  const complete = await frame(260, false, 760, true);
  expect(complete.markers).toHaveLength(5);
  expect(focus(complete).opacity).toBe(1);
  expect(focus(complete).edge).toBe(46);
  await capture('perspective.png');

  const close = await frame(450, true, 300, false);
  expect(close.topDown).toBe(true);
  expect(close.hatches).toBeLessThan(complete.hatches);
  expect(focus(close).edge).toBe(46);
  await capture('top-close.png');
  const wide = await frame(540, true, 2600, false);
  expect(wide).toEqual(close);
  await capture('top-wide.png');
});
