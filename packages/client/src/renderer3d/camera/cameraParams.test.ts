/** Проверки строгой загрузки обоих профилей и отказа от старой схемы камеры. */
import { describe, expect, it, vi } from 'vitest';
import { CAMERA_PARAMS, parseCameraParams } from './cameraParams';

describe('parseCameraParams', () => {
  it('сохраняет значения после записи и чтения', () => {
    expect(parseCameraParams(JSON.parse(JSON.stringify(CAMERA_PARAMS)))).toEqual(CAMERA_PARAMS);
  });

  it('отклоняет старый формат, неизвестные и отсутствующие параметры', () => {
    expect(() => parseCameraParams({ ...CAMERA_PARAMS, orientation: { lockRotation: true } })).toThrow('cameraParams.orientation');
    expect(() => parseCameraParams({ ...CAMERA_PARAMS, projection: { fov: 40 } })).toThrow('cameraParams.projection.fov');
    expect(() => parseCameraParams({ ...CAMERA_PARAMS, views: { perspective: CAMERA_PARAMS.views.perspective } }))
      .toThrow('cameraParams.views.topDown');
    expect(() => parseCameraParams({ ...CAMERA_PARAMS, focus: { ...CAMERA_PARAMS.focus, meepleDistance: 300 } }))
      .toThrow('cameraParams.focus.meepleDistance');
  });

  it('отклоняет исходный JSON без обязательного поля при загрузке модуля', async () => {
    const source = structuredClone(CAMERA_PARAMS);
    Reflect.deleteProperty(source.projection, 'near');
    vi.resetModules();
    vi.doMock('./cameraParams.json', () => ({ default: source }));
    try {
      await expect(import('./cameraParams')).rejects.toThrow('cameraParams.projection.near');
    } finally {
      vi.doUnmock('./cameraParams.json');
      vi.resetModules();
    }
  });

  it('проверяет конечность, диапазоны профилей, масштаба и времени', () => {
    const params = structuredClone(CAMERA_PARAMS);
    params.views.topDown.pitchDeg = 90;
    expect(() => parseCameraParams(params)).toThrow('cameraParams.views.topDown.pitchDeg');
    params.views.topDown = CAMERA_PARAMS.views.topDown;
    params.views.perspective.fov = 0;
    expect(() => parseCameraParams(params)).toThrow('cameraParams.views.perspective.fov');
    params.views.perspective = CAMERA_PARAMS.views.perspective;
    params.zoom.distance = Infinity;
    expect(() => parseCameraParams(params)).toThrow('cameraParams.zoom.distance');
    params.zoom = CAMERA_PARAMS.zoom;
    params.animation.previewMs = -1;
    expect(() => parseCameraParams(params)).toThrow('cameraParams.animation.previewMs');
  });
});
