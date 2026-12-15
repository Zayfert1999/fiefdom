/** Проверки геометрии кадра для двух профилей, высоты, пропорций и несимметричных перекрытий. */
import { expect, it } from 'vitest';
import { PerspectiveCamera, Vector3 } from 'three';
import { CAMERA_PARAMS } from './cameraParams';
import { boundsCenter, distanceToFrame, FULL_VIEW, isInFrame, measureSafeArea, unionBounds } from './cameraFraming';
import { offsetFromAngles, profileDistance } from './cameraMotion';

const { views, zoom } = CAMERA_PARAMS;
const limits = { minX: -2500, minZ: -2500, maxX: 2500, maxZ: 2500, height: 0 };
const tile = { minX: -50, minZ: -50, maxX: 50, maxZ: 50, height: 16 };
const target = boundsCenter(tile);

it('сохраняет текущую позу, если тайл уже виден', () => {
  const view = { ...views.perspective, aspect: 16 / 9, safe: FULL_VIEW };
  expect(distanceToFrame(view, tile, target, limits, zoom.distance)).toEqual({ ...target, distance: zoom.distance });
});

it('панорамирует только на необходимое расстояние, сохраняя масштаб', () => {
  const view = { ...views.topDown, aspect: 1.5, safe: FULL_VIEW };
  const initial = { x: 320, z: 0 };
  const fit = distanceToFrame(view, tile, initial, limits, zoom.distance);
  expect(fit.distance).toBe(zoom.distance);
  expect(fit.x).toBeGreaterThan(0);
  expect(isInFrame(view, tile, fit, fit.distance)).toBe(true);
  expect(isInFrame(view, tile, { ...fit, x: fit.x + 0.1 }, fit.distance)).toBe(false);
});

it('кадрирует все углы в смещённом HUD кадре обоих профилей, включая портретный экран', () => {
  const safe = { left: -0.75, right: 0.9, bottom: -0.41, top: 0.79 };
  const bounds = { minX: -110, minZ: -126, maxX: 170, maxZ: 198, height: 83 };
  for (const profile of Object.values(views)) {
    for (const aspect of [9 / 16, 16 / 9]) {
      const result = distanceToFrame({ ...profile, aspect, safe }, bounds, target, limits, zoom.minDistance, true);
      const d = profileDistance(result.distance, profile.fov);
      const offset = offsetFromAngles(profile.pitchDeg, profile.yawDeg, d);
      const camera = new PerspectiveCamera(profile.fov, aspect, CAMERA_PARAMS.projection.near, CAMERA_PARAMS.projection.far);
      camera.position.set(result.x + offset.x, offset.y, result.z + offset.z);
      camera.lookAt(result.x, 0, result.z);
      camera.updateMatrixWorld();
      for (const x of [bounds.minX, bounds.maxX]) for (const z of [bounds.minZ, bounds.maxZ]) {
        for (const y of [0, bounds.height]) {
          const projected = new Vector3(x, y, z).project(camera);
          expect(projected.x).toBeGreaterThanOrEqual(safe.left);
          expect(projected.x).toBeLessThanOrEqual(safe.right);
          expect(projected.y).toBeGreaterThanOrEqual(safe.bottom);
          expect(projected.y).toBeLessThanOrEqual(safe.top);
        }
      }
    }
  }
});

it('учитывает высоту, объединяет объекты и ограничивает дистанцию для слишком большого поля', () => {
  const other = { minX: 350, minZ: -510, maxX: 450, maxZ: -410, height: 130 };
  const bounds = unionBounds(tile, other);
  expect(bounds).toEqual({ minX: -50, minZ: -510, maxX: 450, maxZ: 50, height: 130 });
  const view = { ...views.perspective, aspect: 9 / 16, safe: FULL_VIEW };
  const fit = (height: number) => distanceToFrame(view, { ...bounds, height }, target, limits, zoom.minDistance, true).distance;
  expect(fit(bounds.height)).toBeGreaterThan(fit(0));
  const oversized = distanceToFrame(view, { ...bounds, maxX: 1e4 }, target, limits, zoom.minDistance);
  expect(oversized.distance).toBe(zoom.maxDistance);
  expect(oversized.x).toBe(limits.maxX);
});

const rect = (left: number, top: number, right: number, bottom: number) =>
  ({ left, top, right, bottom, width: right - left, height: bottom - top });

it('обрезает HUD и панель действий по фактическим краям', () => {
  const canvas = rect(0, 0, 800, 400);
  expect(measureSafeArea(canvas, [rect(-10, -20, 810, 40), rect(0, 350, 800, 410)]))
    .toEqual({ left: -1, right: 1, top: 0.8, bottom: -0.75 });
});

it('сохраняет свободное пространство слева от бокового перекрытия', () => {
  const canvas = rect(0, 0, 400, 800);
  const area = measureSafeArea(canvas, [rect(350, 260, 440, 540)]);
  expect(area).toEqual({ left: -1, right: 0.75, top: 1, bottom: -1 });
  expect(measureSafeArea(canvas, [rect(500, 0, 800, 800)])).toEqual(FULL_VIEW);
});

it('учитывает несколько сторон и полностью закрытый Canvas', () => {
  const canvas = rect(0, 0, 400, 800);
  const area = measureSafeArea(canvas, [rect(0, 0, 400, 120), rect(325, 210, 400, 640), rect(0, 680, 400, 800)]);
  expect(area.right).toBe(0.625);
  expect(area.top).toBeCloseTo(0.7);
  expect(area.bottom).toBeCloseTo(-0.7);
  expect(measureSafeArea(canvas, [canvas])).toEqual({ left: 0, right: 0, top: 0, bottom: 0 });
});
