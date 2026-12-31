/** Математика профилей и движения 3D-камеры. Дистанция в позе выражена в масштабе основного профиля. */
import { CAMERA_PARAMS, type CameraProfile } from './cameraParams';
import { clamp01, lerp, type WorldPoint } from '../board/boardMath';

export const radians = (degrees: number) => degrees * Math.PI / 180;
export const halfFovTangent = (fov: number) => Math.tan(radians(fov) / 2);
const referenceTangent = halfFovTangent(CAMERA_PARAMS.views.perspective.fov);

export const profileDistance = (distance: number, fov: number) => distance * referenceTangent / halfFovTangent(fov);
export const equivalentDistance = (distance: number, fov: number) => distance * halfFovTangent(fov) / referenceTangent;
export const clampZoom = (distance: number) =>
  Math.max(CAMERA_PARAMS.zoom.minDistance, Math.min(CAMERA_PARAMS.zoom.maxDistance, distance));

/** Pitch отсчитывается от земли, yaw от +Z. При yaw=0 экранное право совпадает с +X. */
export function offsetFromAngles(pitchDeg: number, yawDeg: number, distance: number) {
  const pitch = radians(pitchDeg);
  const yaw = radians(yawDeg);
  const horizontal = distance * Math.cos(pitch);
  return { x: horizontal * Math.sin(yaw), y: distance * Math.sin(pitch), z: horizontal * Math.cos(yaw) };
}

const initial = CAMERA_PARAMS.views.perspective;
export const DEFAULT_OFFSET = offsetFromAngles(initial.pitchDeg, initial.yawDeg, CAMERA_PARAMS.zoom.distance);

export function controlsLimits(profile: CameraProfile) {
  const polar = radians(90 - profile.pitchDeg);
  // OrbitControls измеряет азимут в интервале [-π, π] даже во время перехода через ±180°.
  const azimuth = radians(wrapAngle(profile.yawDeg));
  return {
    minPolarAngle: polar,
    maxPolarAngle: polar,
    minAzimuthAngle: azimuth,
    maxAzimuthAngle: azimuth,
    minDistance: profileDistance(CAMERA_PARAMS.zoom.minDistance, profile.fov),
    maxDistance: profileDistance(CAMERA_PARAMS.zoom.maxDistance, profile.fov),
  };
}

export interface CameraPose extends CameraProfile, WorldPoint {
  distance: number;
}

const wrapAngle = (angle: number) => ((angle + 180) % 360 + 360) % 360 - 180;
export const smoothstep = (t: number) => t * t * (3 - 2 * t);
export const smoothingStep = (smoothing: number, delta: number) => 1 - Math.exp(-smoothing * delta);

export function interpolatePose(from: CameraPose, to: CameraPose, fraction: number): CameraPose {
  if (fraction >= 1) return to;
  return {
    x: lerp(from.x, to.x, fraction),
    z: lerp(from.z, to.z, fraction),
    distance: lerp(from.distance, to.distance, fraction),
    pitchDeg: lerp(from.pitchDeg, to.pitchDeg, fraction),
    yawDeg: wrapAngle(from.yawDeg + wrapAngle(to.yawDeg - from.yawDeg) * fraction),
    fov: lerp(from.fov, to.fov, fraction),
  };
}

export type MotionKind = 'keyboard' | 'view' | 'reset' | 'overview' | 'inspect' | 'preview' | 'meeple' | 'restore' | 'completion';
export interface CameraMotion {
  kind: MotionKind;
  from: CameraPose;
  to: CameraPose;
  elapsed: number;
  duration: number;
  /** Во время жеста профиль меняется поверх фактической позиции и масштаба MapControls. */
  live?: boolean;
}

const priority: Record<MotionKind, number> = {
  keyboard: 3, view: 2, reset: 2, overview: 2, inspect: 2, preview: 1, meeple: 1, restore: 1, completion: 0,
};

export function acceptsMotion(active: CameraMotion | null, kind: MotionKind, dragging: boolean): boolean {
  return !dragging && (!active || priority[kind] >= priority[active.kind]);
}

export function samePose(a: CameraPose, b: CameraPose): boolean {
  return Math.hypot(a.x - b.x, a.z - b.z, a.distance - b.distance) < 0.01 &&
    Math.abs(a.pitchDeg - b.pitchDeg) < 0.01 && Math.abs(wrapAngle(a.yawDeg - b.yawDeg)) < 0.01 &&
    Math.abs(a.fov - b.fov) < 0.01;
}

export function stepMotion(motion: CameraMotion, current: CameraPose, delta: number) {
  const elapsed = motion.elapsed + delta * 1000;
  const interactive = motion.kind === 'keyboard';
  const fraction = interactive
    ? smoothingStep(CAMERA_PARAMS.focus.smoothing, delta)
    : smoothstep(clamp01(elapsed / motion.duration));
  const pose = interpolatePose(interactive ? current : motion.from, motion.to, fraction);
  const done = interactive ? samePose(pose, motion.to) : elapsed >= motion.duration;
  const next = done ? motion.to : pose;
  return {
    pose: motion.live ? { ...next, x: current.x, z: current.z, distance: current.distance } : next,
    motion: done ? null : { ...motion, elapsed },
  };
}

/** Ручной ввод отбрасывает прежнюю цель. Незаконченный профиль дойдёт до конца поверх жеста. */
export function interruptMotion(active: CameraMotion | null, current: CameraPose, profile: CameraProfile): CameraMotion | null {
  const to = { ...current, ...profile };
  if (samePose(current, to)) return null;
  if (active?.live) return active;
  return {
    kind: 'view', from: current, to, elapsed: 0, live: true,
    duration: active?.kind === 'view' ? active.duration - active.elapsed : CAMERA_PARAMS.animation.viewSwitchMs,
  };
}
