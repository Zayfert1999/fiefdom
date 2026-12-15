/** Кадрирование доски по углам мирового объёма и измеренной свободной области Canvas. */
import { CAMERA_PARAMS, type CameraProfile } from './cameraParams';
import { halfFovTangent, offsetFromAngles, profileDistance, radians } from './cameraMotion';
import type { WorldPoint } from '../board/boardMath';

export interface BoardBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  height: number;
}

/** Координаты NDC, вертикальная ось направлена вверх. */
export interface SafeArea {
  left: number;
  right: number;
  bottom: number;
  top: number;
}

export const FULL_VIEW: SafeArea = { left: -1, right: 1, bottom: -1, top: 1 };
type Plane = WorldPoint & { y: number; constant: number };
type FrameCamera = CameraProfile & { aspect: number; safe: SafeArea };

export function unionBounds(a: BoardBounds | null, b: BoardBounds): BoardBounds {
  if (!a) return b;
  return {
    minX: Math.min(a.minX, b.minX), maxX: Math.max(a.maxX, b.maxX),
    minZ: Math.min(a.minZ, b.minZ), maxZ: Math.max(a.maxZ, b.maxZ),
    height: Math.max(a.height, b.height),
  };
}

export const boundsCenter = (bounds: BoardBounds): WorldPoint => ({
  x: (bounds.minX + bounds.maxX) / 2,
  z: (bounds.minZ + bounds.maxZ) / 2,
});

export const clampTarget = ({ x, z }: WorldPoint, limits: BoardBounds): WorldPoint => ({
  x: Math.max(limits.minX, Math.min(limits.maxX, x)),
  z: Math.max(limits.minZ, Math.min(limits.maxZ, z)),
});

function axes(camera: CameraProfile) {
  const pitch = radians(camera.pitchDeg);
  const yaw = radians(camera.yawDeg);
  return {
    right: { x: Math.cos(yaw), y: 0, z: -Math.sin(yaw) },
    up: { x: -Math.sin(pitch) * Math.sin(yaw), y: Math.cos(pitch), z: -Math.sin(pitch) * Math.cos(yaw) },
    back: offsetFromAngles(camera.pitchDeg, camera.yawDeg, 1),
  };
}

/**
 * Грани усечённой пирамиды записываем без деления на глубину. Для фиксированного
 * расстояния каждая грань отсекает полуплоскость допустимых целей на земле.
 * Достаточно опорного угла AABB, на котором неравенство выполняется хуже всего.
 */
function framePlanes(camera: FrameCamera, bounds: BoardBounds, distance: number, fill: number) {
  const { right, up, back } = axes(camera);
  const { left, right: edge, bottom, top } = camera.safe;
  const midX = (left + edge) / 2;
  const midY = (bottom + top) / 2;
  const spreadX = (edge - left) * fill / 2;
  const spreadY = (top - bottom) * fill / 2;
  const v = halfFovTangent(camera.fov);
  const h = v * camera.aspect;

  function plane(axis: typeof back, sign: number, slope: number): Plane {
    const x = sign * axis.x - slope * back.x;
    const y = sign * axis.y - slope * back.y;
    const z = sign * axis.z - slope * back.z;
    const support = x * (x < 0 ? bounds.maxX : bounds.minX) + y * (y < 0 ? bounds.height : 0) +
      z * (z < 0 ? bounds.maxZ : bounds.minZ);
    return { x, y, z, constant: slope * distance + support };
  }

  const near = plane(back, -1, 0);
  near.constant += distance - CAMERA_PARAMS.projection.near;
  return [
    plane(right, 1, -(midX - spreadX) * h),
    plane(right, -1, (midX + spreadX) * h),
    plane(up, 1, -(midY - spreadY) * v),
    plane(up, -1, (midY + spreadY) * v),
    near,
  ];
}

const margin = (plane: Plane, target: WorldPoint) => plane.constant - plane.x * target.x - plane.z * target.z;

export function isInFrame(camera: FrameCamera, bounds: BoardBounds, target: WorldPoint, distance: number): boolean {
  return framePlanes(camera, bounds, profileDistance(distance, camera.fov), 1).every(p => margin(p, target) >= -1e-8);
}

function closestTarget(planes: Plane[], target: WorldPoint, limits: BoardBounds): WorldPoint | null {
  const preferred = clampTarget(target, limits);
  if (planes.every(p => margin(p, preferred) >= -1e-8)) return preferred;

  let polygon: WorldPoint[] = [
    { x: limits.minX, z: limits.minZ }, { x: limits.maxX, z: limits.minZ },
    { x: limits.maxX, z: limits.maxZ }, { x: limits.minX, z: limits.maxZ },
  ];
  for (const plane of planes) {
    const clipped: WorldPoint[] = [];
    let a = polygon[polygon.length - 1];
    let da = margin(plane, a);
    for (const b of polygon) {
      const db = margin(plane, b);
      if ((da >= 0) !== (db >= 0)) {
        const t = da / (da - db);
        clipped.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
      }
      if (db >= 0) clipped.push(b);
      a = b;
      da = db;
    }
    if (!clipped.length) return null;
    polygon = clipped;
  }

  // Если текущая цель вне допустимого многоугольника, ближайшая лежит на его ребре.
  let nearest = polygon[0];
  let best = Infinity;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const lengthSq = dx * dx + dz * dz;
    const fraction = lengthSq === 0 ? 0 : Math.max(0, Math.min(1,
      ((preferred.x - a.x) * dx + (preferred.z - a.z) * dz) / lengthSq));
    const point = { x: a.x + dx * fraction, z: a.z + dz * fraction };
    const gap = Math.hypot(point.x - preferred.x, point.z - preferred.z);
    if (gap < best) {
      nearest = point;
      best = gap;
    }
  }
  return nearest;
}

/** Центр безопасной области лежит на луче, который пересекает плоскость цели. */
function centeredTarget(camera: FrameCamera, center: WorldPoint, distance: number): WorldPoint {
  const { back, right, up } = axes(camera);
  const v = halfFovTangent(camera.fov);
  const sx = (camera.safe.left + camera.safe.right) * v * camera.aspect / 2;
  const sy = (camera.safe.bottom + camera.safe.top) * v / 2;
  const rayY = -back.y + sy * up.y;
  // Пресет иногда видит горизонт. Для такого ракурса не ищем пересечение за камерой.
  if (rayY >= -1e-8) return center;
  const depth = -distance * back.y / rayY;
  return {
    x: center.x - distance * back.x - depth * (-back.x + sx * right.x + sy * up.x),
    z: center.z - distance * back.z - depth * (-back.z + sx * right.z + sy * up.z),
  };
}

export function distanceToFrame(
  camera: FrameCamera,
  bounds: BoardBounds,
  target: WorldPoint,
  limits: BoardBounds,
  minDistance: number,
  center = false,
): WorldPoint & { distance: number } {
  function fit(distance: number, fill: number) {
    const actual = profileDistance(distance, camera.fov);
    const preferred = center ? centeredTarget(camera, target, actual) : target;
    return closestTarget(framePlanes(camera, bounds, actual, fill), preferred, limits);
  }

  const fill = CAMERA_PARAMS.focus.frameFill;
  const atCurrent = fit(minDistance, center ? fill : 1);
  if (atCurrent) return { ...atCurrent, distance: minDistance };

  let lo = minDistance;
  let hi = CAMERA_PARAMS.zoom.maxDistance;
  // Если запас по краям недостижим даже на максимуме, используем всю свободную область.
  const zoomFill = fit(hi, fill) ? fill : 1;
  let fitted = fit(hi, zoomFill);
  if (!fitted) {
    const fallback = centeredTarget(camera, boundsCenter(bounds), profileDistance(hi, camera.fov));
    return { ...clampTarget(fallback, limits), distance: hi };
  }

  while (hi - lo > 0.05) {
    const middle = (lo + hi) / 2;
    const candidate = fit(middle, zoomFill);
    if (candidate) {
      fitted = candidate;
      hi = middle;
    } else {
      lo = middle;
    }
  }
  return { ...fitted, distance: hi };
}

/** Сводим перекрытия у краёв к безопасной прямоугольной полосе на игровой доске. */
export function measureSafeArea(canvas: DOMRect, overlays: readonly DOMRect[]): SafeArea {
  const area = { ...FULL_VIEW };
  if (canvas.width <= 0 || canvas.height <= 0) return area;
  for (const rect of overlays) {
    if (rect.height <= 0 || rect.width <= 0 || rect.right <= canvas.left || rect.left >= canvas.right ||
        rect.top >= canvas.bottom || rect.bottom <= canvas.top) continue;
    if ((rect.top + rect.bottom) / 2 < (canvas.top + canvas.bottom) / 2) {
      area.top = Math.min(area.top, 1 - 2 * (rect.bottom - canvas.top) / canvas.height);
    } else {
      area.bottom = Math.max(area.bottom, 1 - 2 * (rect.top - canvas.top) / canvas.height);
    }
  }
  return area.top > area.bottom ? area : FULL_VIEW;
}
