/** Проверки строгой загрузки, проекции и допустимых углов камеры. */
import { describe, expect, it } from 'vitest';
import { CAMERA_PARAMS, controlsLimits, offsetFromAngles, parseCameraParams } from './cameraParams';

describe('parseCameraParams', () => {
  it('сохраняет значения после записи и чтения', () => {
    expect(parseCameraParams(JSON.parse(JSON.stringify(CAMERA_PARAMS)))).toEqual(CAMERA_PARAMS);
  });

  it('отклоняет неизвестные и отсутствующие параметры', () => {
    expect(() => parseCameraParams({ ...CAMERA_PARAMS, unknown: true })).toThrow('cameraParams.unknown');
    expect(() => parseCameraParams({ ...CAMERA_PARAMS, projection: { fov: 40 } })).toThrow('cameraParams.projection.near');
  });

  it('проверяет конечность и границы приближения', () => {
    expect(() => parseCameraParams({ ...CAMERA_PARAMS, zoom: { ...CAMERA_PARAMS.zoom, distance: Infinity } }))
      .toThrow('cameraParams.zoom.distance');
    expect(() => parseCameraParams({ ...CAMERA_PARAMS, zoom: { ...CAMERA_PARAMS.zoom, minDistance: 900 } }))
      .toThrow('cameraParams.zoom.distance');
  });
});

describe('offsetFromAngles', () => {
  it('сохраняет расстояние, наклон и поворот', () => {
    const { x, y, z } = offsetFromAngles(30, 45, 100);
    expect(Math.hypot(x, y, z)).toBeCloseTo(100, 9);
    expect(Math.asin(y / 100) * (180 / Math.PI)).toBeCloseTo(30, 9);
    expect(Math.atan2(x, z) * (180 / Math.PI)).toBeCloseTo(45, 9);
  });

  it('yaw 0 — камера строго на юге (+z)', () => {
    const { x, z } = offsetFromAngles(30, 0, 100);
    expect(x).toBeCloseTo(0, 9);
    expect(z).toBeGreaterThan(0);
  });

  it('pitch 30° на единичное расстояние: высота 0.5', () => {
    expect(offsetFromAngles(30, 45, 1).y).toBeCloseTo(0.5, 9);
  });
});

describe('controlsLimits', () => {
  it('жёсткая камера: вращение выключено, углы зафиксированы', () => {
    const limits = controlsLimits({ ...CAMERA_PARAMS.orientation, lockRotation: true });
    expect(limits.enableRotate).toBe(false);
    expect(limits.minPolarAngle).toBe(limits.maxPolarAngle);
    expect(limits.minPolarAngle).toBeCloseTo((45 * Math.PI) / 180, 9);
    expect(limits.minAzimuthAngle).toBeCloseTo(Math.PI / 4, 9);
    expect(limits.maxAzimuthAngle).toBeCloseTo(Math.PI / 4, 9);
  });

  it('свободная камера: наклон в пределах, поворот без ограничений', () => {
    const limits = controlsLimits({ ...CAMERA_PARAMS.orientation, lockRotation: false, pitchMinDeg: 20, pitchMaxDeg: 80 });
    expect(limits.enableRotate).toBe(true);
    expect(limits.minPolarAngle).toBeCloseTo((10 * Math.PI) / 180, 9);
    expect(limits.maxPolarAngle).toBeCloseTo((70 * Math.PI) / 180, 9);
    expect(limits.minAzimuthAngle).toBe(-Infinity);
  });
});
