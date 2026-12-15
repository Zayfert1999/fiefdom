/** Тесты позы и приоритетов движения камеры без DOM и WebGL. */
import { describe, expect, it } from 'vitest';
import { TILE_SIZE, WORLD_BOUNDS } from '@fiefdom/shared/game/constants';
import { CAMERA_PARAMS } from './cameraParams';
import {
  acceptsMotion, controlsLimits, equivalentDistance, halfFovTangent, interpolatePose, interruptMotion,
  offsetFromAngles, profileDistance, radians, stepMotion, type CameraMotion,
} from './cameraMotion';

const { views, zoom, animation } = CAMERA_PARAMS;
const from = { ...views.perspective, x: -110, z: 250, distance: 620 };
const to = { ...from, ...views.topDown };
const switching: CameraMotion = { kind: 'view', from, to, elapsed: 0, duration: animation.viewSwitchMs };

describe('профили камеры', () => {
  it('сохраняет длину и углы смещения', () => {
    const { x, y, z } = offsetFromAngles(30, 45, 100);
    expect(y).toBeCloseTo(50);
    expect(Math.hypot(x, y, z)).toBeCloseTo(100);
    expect(Math.atan2(x, z)).toBeCloseTo(radians(45));
    expect(offsetFromAngles(89, 0, 100).x).toBe(0);
  });

  it('сохраняет масштаб в центре на каждом промежуточном FOV и меняет лимиты MapControls', () => {
    for (const fraction of [0, 0.25, 0.5, 0.75, 1]) {
      const pose = interpolatePose(from, to, fraction);
      const actual = profileDistance(pose.distance, pose.fov);
      expect(actual * halfFovTangent(pose.fov)).toBeCloseTo(from.distance * halfFovTangent(from.fov), 8);
      const limits = controlsLimits(pose);
      expect(equivalentDistance(limits.minDistance, pose.fov)).toBeCloseTo(zoom.minDistance);
      expect(equivalentDistance(limits.maxDistance, pose.fov)).toBeCloseTo(zoom.maxDistance);
      expect(limits.minPolarAngle).toBeCloseTo(radians(90 - pose.pitchDeg));
      expect(limits.maxPolarAngle).toBe(limits.minPolarAngle);
      expect(limits.maxAzimuthAngle).toBe(limits.minAzimuthAngle);
    }
  });

  it('дальняя плоскость покрывает мировую сетку при максимальном отдалении на всём переходе', () => {
    const spanX = (WORLD_BOUNDS.maxX - WORLD_BOUNDS.minX + 5) * TILE_SIZE;
    const spanZ = (WORLD_BOUNDS.maxY - WORLD_BOUNDS.minY + 5) * TILE_SIZE;
    for (let i = 0; i <= 100; i++) {
      const pose = interpolatePose(from, to, i / 100);
      const back = offsetFromAngles(pose.pitchDeg, pose.yawDeg, 1);
      const farthestDepth = profileDistance(zoom.maxDistance, pose.fov) + Math.abs(back.x) * spanX + Math.abs(back.z) * spanZ;
      expect(farthestDepth).toBeLessThan(CAMERA_PARAMS.projection.far);
    }
  });
});

describe('движение камеры', () => {
  it('интерполирует кратчайший азимут и устанавливает точные конечные значения', () => {
    expect(interpolatePose({ ...from, yawDeg: 175 }, { ...to, yawDeg: -175 }, 0.5).yawDeg).toBe(-180);
    const half = stepMotion(switching, from, switching.duration / 2000);
    expect(half.pose.fov).toBe((from.fov + to.fov) / 2);
    expect(stepMotion(half.motion ?? switching, half.pose, switching.duration / 1000)).toEqual({ pose: to, motion: null });
  });

  it('повторно переключает вид из фактической промежуточной позы', () => {
    const half = stepMotion(switching, from, switching.duration / 2000);
    const reverse = { ...switching, from: half.pose, to: from };
    expect(stepMotion(reverse, half.pose, 0).pose).toEqual(half.pose);
    expect(stepMotion(reverse, half.pose, switching.duration / 1000).pose).toEqual(from);
  });

  it('жест отменяет кадрирование и оставляет изменение профиля поверх фактического панорамирования', () => {
    const preview: CameraMotion = { ...switching, kind: 'preview', to: { ...from, x: 700 } };
    expect(interruptMotion(preview, from, views.perspective)).toBe(null);
    const half = stepMotion(switching, from, switching.duration / 2000);
    const live = interruptMotion(half.motion, half.pose, views.topDown);
    expect(live?.live).toBe(true);
    const moved = { ...half.pose, x: 111, z: 321, distance: 450 };
    expect(stepMotion(live ?? switching, moved, switching.duration / 2000).pose).toEqual({ ...moved, ...views.topDown });
    expect(acceptsMotion(switching, 'completion', false)).toBe(false);
    expect(acceptsMotion(preview, 'preview', false)).toBe(true);
    expect(acceptsMotion(null, 'preview', true)).toBe(false);
  });

  it('сглаживает короткие и длинные кадры с одинаковой скоростью', () => {
    const keyboard: CameraMotion = { ...switching, kind: 'keyboard', to: { ...from, x: 100 } };
    const half = stepMotion(keyboard, from, 0.1);
    expect(stepMotion(half.motion ?? keyboard, half.pose, 0.1).pose.x).toBeCloseTo(stepMotion(keyboard, from, 0.2).pose.x);
  });
});
