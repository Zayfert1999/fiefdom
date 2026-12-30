/** Вычисляет и кеширует опору модели в постоянной позе, до поворота вокруг Y. */
import { Box3, Vector3, type BufferGeometry, type Matrix4 } from 'three';

export interface UnitFootprint {
  centerX: number;
  centerZ: number;
  baseY: number;
  width: number;
  depth: number;
}

const footprints = new WeakMap<BufferGeometry, Map<string, UnitFootprint | null>>();
const EPSILON = 1e-6;

function measure(bounds: Box3): UnitFootprint | null {
  const { min, max } = bounds;
  const width = max.x - min.x;
  const depth = max.z - min.z;
  if (!(width > EPSILON && depth > EPSILON)) return null;
  return { width, depth, centerX: (min.x + max.x) / 2, centerZ: (min.z + max.z) / 2, baseY: min.y };
}

function calculate(geometry: BufferGeometry, transform: Matrix4, ratio: number): UnitFootprint | null {
  const position = geometry.getAttribute('position');
  if (!position || position.count === 0) return null;

  const vertices: Vector3[] = [];
  const full = new Box3();
  for (let i = 0; i < position.count; i++) {
    const vertex = new Vector3().fromBufferAttribute(position, i).applyMatrix4(transform);
    if (![vertex.x, vertex.y, vertex.z].every(Number.isFinite)) return null;
    vertices.push(vertex);
    full.expandByPoint(vertex);
  }
  if (full.max.y - full.min.y <= EPSILON) return measure(full);

  const limit = full.min.y + (full.max.y - full.min.y) * ratio;
  const base = new Box3();
  for (const vertex of vertices) if (vertex.y <= limit) base.expandByPoint(vertex);

  // У простых GLB между подошвой и верхом часто нет промежуточного ряда вершин.
  // Срез учитывает пересечение каждого ребра с верхней границей полосы.
  const cut = new Vector3();
  const index = geometry.getIndex();
  const count = index?.count ?? vertices.length;
  for (let i = 0; i + 2 < count; i += 3) {
    for (let edge = 0; edge < 3; edge++) {
      const a = i + edge, b = i + (edge + 1) % 3;
      const from = vertices[index ? index.getX(a) : a], to = vertices[index ? index.getX(b) : b];
      if (!from || !to || (from.y <= limit) === (to.y <= limit)) continue;
      base.expandByPoint(cut.copy(from).lerp(to, (limit - from.y) / (to.y - from.y)));
    }
  }
  return measure(base) ?? measure(full);
}

export function getUnitFootprint(geometry: BufferGeometry, transform: Matrix4, ratio: number): UnitFootprint | null {
  let entries = footprints.get(geometry);
  if (!entries) footprints.set(geometry, entries = new Map());
  const key = [ratio, ...transform.elements].join(',');
  if (!entries.has(key)) entries.set(key, calculate(geometry, transform, ratio));
  return entries.get(key) ?? null;
}
