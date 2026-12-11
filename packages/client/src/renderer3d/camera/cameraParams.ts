/** Параметры 3D-камеры игры. Углы отсчитываются от плоскости доски и юга (+z). */
import { configRange, validateConfigShape } from '../../configValidation';
import rawParams from './cameraParams.json';

export type CameraParams = typeof rawParams;

export function parseCameraParams(input: unknown): CameraParams {
  validateConfigShape(input, rawParams, 'cameraParams');
  const params = input as CameraParams;
  const { projection, orientation, zoom, controls, focus } = params;
  configRange(projection.fov, 10, 100, 'cameraParams.projection.fov');
  configRange(projection.near, 0.01, Infinity, 'cameraParams.projection.near');
  if (projection.far <= projection.near) throw new Error('cameraParams.projection.far: должна превышать near');
  configRange(orientation.pitchDeg, 5, 89, 'cameraParams.orientation.pitchDeg');
  configRange(orientation.yawDeg, -180, 180, 'cameraParams.orientation.yawDeg');
  configRange(orientation.pitchMinDeg, 5, 85, 'cameraParams.orientation.pitchMinDeg');
  configRange(orientation.pitchMaxDeg, orientation.pitchMinDeg, 89, 'cameraParams.orientation.pitchMaxDeg');
  if (!orientation.lockRotation) {
    configRange(orientation.pitchDeg, orientation.pitchMinDeg, orientation.pitchMaxDeg, 'cameraParams.orientation.pitchDeg');
  }
  configRange(zoom.minDistance, 20, 5000, 'cameraParams.zoom.minDistance');
  configRange(zoom.maxDistance, Math.max(50, zoom.minDistance), 20000, 'cameraParams.zoom.maxDistance');
  configRange(zoom.distance, zoom.minDistance, zoom.maxDistance, 'cameraParams.zoom.distance');
  configRange(controls.dampingFactor, 0, 1, 'cameraParams.controls.dampingFactor');
  configRange(controls.keyboardPanTiles, 0, Infinity, 'cameraParams.controls.keyboardPanTiles');
  configRange(controls.keyboardZoomFactor, 1, Infinity, 'cameraParams.controls.keyboardZoomFactor');
  configRange(focus.smoothing, 1, 30, 'cameraParams.focus.smoothing');
  configRange(focus.meepleDistance, zoom.minDistance, zoom.maxDistance, 'cameraParams.focus.meepleDistance');
  return params;
}

export const CAMERA_PARAMS = parseCameraParams(rawParams);

const toRadians = (degrees: number): number => (degrees * Math.PI) / 180;

/** Смещение камеры от цели для углов и расстояния (формула в шапке файла) */
export function offsetFromAngles(
  pitchDeg: number,
  yawDeg: number,
  distance: number
): { x: number; y: number; z: number } {
  const pitch = toRadians(pitchDeg);
  const yaw = toRadians(yawDeg);
  return {
    x: distance * Math.cos(pitch) * Math.sin(yaw),
    y: distance * Math.sin(pitch),
    z: distance * Math.cos(pitch) * Math.cos(yaw),
  };
}

/** Смещение камеры по умолчанию (старт, сброс по хоткею) */
export const DEFAULT_OFFSET = offsetFromAngles(CAMERA_PARAMS.orientation.pitchDeg, CAMERA_PARAMS.orientation.yawDeg, CAMERA_PARAMS.zoom.distance);

// ============================================
// 🎛 ПАРАМЕТРЫ MapControls
// ============================================
export interface ControlsLimits {
  readonly enableRotate: boolean;
  /** Полярный угол OrbitControls: от вертикали (0 — строго сверху) */
  readonly minPolarAngle: number;
  readonly maxPolarAngle: number;
  readonly minAzimuthAngle: number;
  readonly maxAzimuthAngle: number;
}

export function controlsLimits(orientation: CameraParams['orientation']): ControlsLimits {
  if (orientation.lockRotation) {
    const polar = toRadians(90 - orientation.pitchDeg);
    const azimuth = toRadians(orientation.yawDeg);
    return {
      enableRotate: false,
      minPolarAngle: polar,
      maxPolarAngle: polar,
      minAzimuthAngle: azimuth,
      maxAzimuthAngle: azimuth,
    };
  }
  return {
    enableRotate: true,
    // Больший наклон к земле = больший полярный угол
    minPolarAngle: toRadians(90 - orientation.pitchMaxDeg),
    maxPolarAngle: toRadians(90 - orientation.pitchMinDeg),
    minAzimuthAngle: -Infinity,
    maxAzimuthAngle: Infinity,
  };
}
