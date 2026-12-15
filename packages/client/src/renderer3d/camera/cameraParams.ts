/** Строгий контракт JSON камеры и профили, общие для сцены, кадрирования и управления. */
import { configRange, validateConfigShape } from '../../configValidation';
import rawParams from './cameraParams.json';

const profileShape = { pitchDeg: 0, yawDeg: 0, fov: 0 };
const cameraShape = {
  projection: { near: 0, far: 0 },
  views: { perspective: profileShape, topDown: profileShape },
  zoom: { distance: 0, minDistance: 0, maxDistance: 0 },
  controls: { dampingFactor: 0, keyboardPanTiles: 0, keyboardZoomFactor: 0 },
  focus: { smoothing: 0, startupRadiusTiles: 0, meepleRadiusTiles: 0, frameFill: 0 },
  animation: { previewMs: 0, meepleMs: 0, restoreMs: 0, completionMs: 0, viewSwitchMs: 0, resetMs: 0, overviewMs: 0 },
};

export type CameraParams = typeof cameraShape;
export type CameraView = keyof CameraParams['views'];
export type CameraProfile = CameraParams['views'][CameraView];

export function parseCameraParams(input: unknown): CameraParams {
  validateConfigShape(input, cameraShape, 'cameraParams');
  const params = input as CameraParams;
  const { projection, views, zoom, controls, focus, animation } = params;
  configRange(projection.near, 0.01, Infinity, 'cameraParams.projection.near');
  if (projection.far <= projection.near) throw new Error('cameraParams.projection.far должна превышать near');
  for (const [view, profile] of Object.entries(views)) {
    const path = 'cameraParams.views.' + view;
    configRange(profile.pitchDeg, 5, 89, path + '.pitchDeg');
    configRange(profile.yawDeg, -180, 180, path + '.yawDeg');
    configRange(profile.fov, 10, 100, path + '.fov');
  }
  configRange(zoom.minDistance, 20, 5000, 'cameraParams.zoom.minDistance');
  configRange(zoom.maxDistance, Math.max(50, zoom.minDistance), 20000, 'cameraParams.zoom.maxDistance');
  configRange(zoom.distance, zoom.minDistance, zoom.maxDistance, 'cameraParams.zoom.distance');
  configRange(controls.dampingFactor, 0, 1, 'cameraParams.controls.dampingFactor');
  configRange(controls.keyboardPanTiles, 0, Infinity, 'cameraParams.controls.keyboardPanTiles');
  configRange(controls.keyboardZoomFactor, 1, Infinity, 'cameraParams.controls.keyboardZoomFactor');
  configRange(focus.smoothing, 1, 30, 'cameraParams.focus.smoothing');
  configRange(focus.startupRadiusTiles, 0, 5, 'cameraParams.focus.startupRadiusTiles');
  configRange(focus.meepleRadiusTiles, 0, 5, 'cameraParams.focus.meepleRadiusTiles');
  configRange(focus.frameFill, 0.1, 1, 'cameraParams.focus.frameFill');
  for (const [key, value] of Object.entries(animation)) {
    configRange(value, 1, Infinity, 'cameraParams.animation.' + key);
  }
  return params;
}

export const CAMERA_PARAMS = parseCameraParams(rawParams);
