/** Проецирует эллипс опоры на верхние грани выбранной игровой поверхности. */
import { meshSurfaceTriangles, type MeshGroup, type TileMeshData } from '@/geometry/tile/tileMesh';
import type { UnitFootprint } from './unitFootprint';

export interface ContactSurface {
  mesh: TileMeshData;
  /** Перенос и поворот меша. У регионов поля вершины уже в координатах доски. */
  x: number;
  z: number;
  yaw: number;
  accepts: (group: MeshGroup) => boolean;
}

interface ContactPlacement {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

interface ContactScale {
  widthScale: number;
  depthScale: number;
  liftScale: number;
}

interface Point {
  x: number;
  z: number;
}

function frame({ x, z, yaw }: { x: number; z: number; yaw: number }) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return {
    toWorld: (p: Point) => ({ x: x + c * p.x + s * p.z, z: z - s * p.x + c * p.z }),
    toLocal: (p: Point) => ({ x: c * (p.x - x) - s * (p.z - z), z: s * (p.x - x) + c * (p.z - z) }),
  };
}

export function projectContactShadow(
  surface: ContactSurface, placement: ContactPlacement, footprint: UnitFootprint, scale: ContactScale,
) {
  const radiusX = footprint.width * scale.widthScale / 2;
  const radiusZ = footprint.depth * scale.depthScale / 2;
  if (!Number.isFinite(radiusX * scale.liftScale) || !Number.isFinite(radiusZ * scale.liftScale)) return null;

  const unit = frame(placement);
  const ground = frame(surface);
  const center = { x: footprint.centerX, z: footprint.centerZ };
  const corners = [-1, 1].flatMap(x => [-1, 1].map(z => ground.toLocal(unit.toWorld({
    x: center.x + x * radiusX * scale.liftScale,
    z: center.z + z * radiusZ * scale.liftScale,
  }))));
  const xs = corners.map(point => point.x), zs = corners.map(point => point.z);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
  const { indices, positions, normals, groups } = surface.mesh;
  const candidates = meshSurfaceTriangles(surface.mesh, minX, minZ, maxX, maxZ);
  const chosen = groups.filter(surface.accepts);
  const out: number[] = [];
  const coords: number[] = [];
  const copied = new Set<string>();
  const anchor = ground.toLocal(unit.toWorld(center));
  const origin = ground.toLocal(placement);
  const modelBaseY = placement.y + footprint.baseY;
  const supportTolerance = Math.min(footprint.width, footprint.depth) / 2;
  let supportHeight = -Infinity;
  let originHeight = -Infinity;

  for (const offset of candidates) {
    if (!chosen.some(({ start, count }) => offset >= start && offset < start + count)) continue;
    const corners = [indices[offset], indices[offset + 1], indices[offset + 2]].map(index => 3 * index);
    if (corners.some(index => normals[index + 1] <= 0.01)) continue;
    const [a, b, c] = corners.map(index => ({
      x: positions[index], y: positions[index + 1], z: positions[index + 2],
    }));
    if (Math.max(a.x, b.x, c.x) < minX || Math.min(a.x, b.x, c.x) > maxX ||
        Math.max(a.z, b.z, c.z) < minZ || Math.min(a.z, b.z, c.z) > maxZ) continue;
    if (a.y === b.y && a.y === c.y && Math.abs(a.y - modelBaseY) > supportTolerance) continue;

    // Знак площади XZ соответствует нормали вверх. Вниз и вертикально
    // ориентированные грани не участвуют даже при сглаженных нормалях.
    const det = (b.z - c.z) * (a.x - c.x) + (c.x - b.x) * (a.z - c.z);
    if (!(det < -1e-12)) continue;
    const heightAt = ({ x, z }: Point) => {
      const u = ((b.z - c.z) * (x - c.x) + (c.x - b.x) * (z - c.z)) / det;
      const v = ((c.z - a.z) * (x - c.x) + (a.x - c.x) * (z - c.z)) / det;
      const w = 1 - u - v;
      return Math.min(u, v, w) >= -1e-6 ? a.y * u + b.y * v + c.y * w : -Infinity;
    };
    supportHeight = Math.max(supportHeight, heightAt(anchor));
    originHeight = Math.max(originHeight, heightAt(origin));

    const key = [a, b, c].map(({ x, y, z }) => `${x},${y},${z}`).sort().join(';');
    if (copied.has(key)) continue;
    copied.add(key);
    for (const point of [a, b, c]) {
      const world = ground.toWorld(point);
      const local = unit.toLocal(world);
      out.push(world.x - placement.x, point.y - placement.y, world.z - placement.z);
      coords.push((local.x - center.x) / radiusX, (local.z - center.z) / radiusZ);
    }
  }
  // На стыке смещённый центр опоры может выйти за выбранную поверхность.
  // Проверяем точку установки, сохраняя обрезку тени по краю поверхности.
  if (supportHeight === -Infinity) supportHeight = originHeight;
  if (!out.length || Math.abs(supportHeight - modelBaseY) > supportTolerance) return null;
  return { positions: new Float32Array(out), coordinates: new Float32Array(coords) };
}
