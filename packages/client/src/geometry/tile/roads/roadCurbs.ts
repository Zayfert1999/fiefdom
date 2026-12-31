/** Строит каменные блоки с прямоугольным сечением по окончательным краям покрытия. */
import type { MultiPolygon, Point } from '@fiefdom/shared/geometry/types';
import { createSeededRandom } from '@fiefdom/shared/prng/seedRandom';
import { roadSectionRange } from '../geometryProcessor';
import { HALF } from '../generators/sides';
import type { MeshPaintPart, MeshParams, TileMeshData } from '../tileMesh';
import type { TileGeometryResult } from '../types';
import type { RoadCurbParams } from './curbParams';

type Vec3 = readonly [number, number, number];
interface EdgePoint {
  point: Point;
  outward: Point;
  /** Положение вдоль общей оси дороги, а не вдоль одного из её краёв. */
  axis: number;
}

export interface CurbBlock {
  readonly sections: readonly EdgePoint[];
  readonly seed: string;
  readonly center: Point;
  readonly yaw: number;
  readonly axis: number;
  readonly length: number;
  readonly clearance: number;
  readonly width: number;
  readonly height: number;
  readonly base: number;
  readonly top: number;
  readonly floor: number;
  readonly side: number;
}

export interface RoadCurbSegment {
  /** Продольная координата покрытия в локальном срезанном диапазоне оси. */
  readonly axisAt?: (point: Point) => number;
  readonly blocks: readonly CurbBlock[];
  readonly ends: readonly [Point, Point];
  readonly length: number;
  readonly width: number;
}

const EPS = 1e-3; // Допуск на округление при булевой обрезке дорожной ленты.
const delta = (a: Point, b: Point): Point => [b[0] - a[0], b[1] - a[1]];
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1];
const cross = (a: Point, b: Point) => a[0] * b[1] - a[1] * b[0];
const distance = (a: Point, b: Point) => Math.hypot(...delta(a, b));
const lerp = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const unit = ([x, z]: Point): Point => {
  const length = Math.hypot(x, z);
  return length > EPS ? [x / length, z / length] : [0, 0];
};
const same = (a: Point, b: Point) => distance(a, b) < EPS;
const last = <T>(items: readonly T[]): T => items[items.length - 1];

function arcLengths(points: readonly Point[]): number[] {
  let length = 0;
  return points.map((point, index) => index > 0 ? (length += distance(points[index - 1], point)) : 0);
}

function interpolate(a: EdgePoint, b: EdgePoint, t: number): EdgePoint {
  return { point: lerp(a.point, b.point, t), outward: lerp(a.outward, b.outward, t), axis: a.axis + (b.axis - a.axis) * t };
}

function curbBlocks(
  edge: readonly EdgePoint[], width: number, params: RoadCurbParams,
  seed: string, side: number, surface: number, field: number,
  trimStart = 0, trimEnd = 0,
): CurbBlock[] {
  const arc = arcLengths(edge.map(({ point }) => point));
  const available = last(arc) - trimStart - trimEnd;
  const target = params.blockLengthRatio * width;
  if (available < target * 0.45) return [];
  const count = Math.max(1, Math.round(available / target));
  const gap = Math.min(width * params.gapRatio, available / count * 0.2);
  const across = width * params.widthRatio;
  const weights = Array.from({ length: count }, (_, index) => {
    const stoneSeed = `${seed}:${index}`;
    const random = createSeededRandom(stoneSeed);
    return { stoneSeed, length: 1 + (2 * random() - 1) * params.lengthVariation, height: 1 + (2 * random() - 1) * params.heightVariation };
  });
  const scale = (available - gap * count) / weights.reduce((sum, stone) => sum + stone.length, 0);
  const sample = (at: number) => {
    const end = arc.findIndex((length, index) => index > 0 && length >= at);
    const index = end < 0 ? arc.length - 1 : end;
    return interpolate(edge[index - 1], edge[index], (at - arc[index - 1]) / (arc[index] - arc[index - 1]));
  };
  let cursor = trimStart + gap / 2;
  return weights.map(({ stoneSeed, length, height }) => {
    const size = length * scale;
    const a = sample(cursor);
    const b = sample(cursor + size);
    const midpoint = cursor + size / 2;
    const mid = sample(midpoint);
    const clearance = Math.min(midpoint, last(arc) - midpoint);
    const sections = [a, ...edge.filter((_, i) => arc[i] > cursor + EPS && arc[i] < cursor + size - EPS), b];
    cursor += size + gap;
    const rise = height * params.heightRatio * width;
    // Лента и перекрёсток плоские. Камень опирается на их уровень, а верх
    // отсчитывается от более высокой из двух поверхностей у кромки.
    const base = Math.min(surface, field) - rise * 0.15;
    const top = Math.max(surface, field) + rise;
    return {
      sections, seed: stoneSeed, side, axis: mid.axis, length: size, clearance,
      width: across, height: rise,
      center: [mid.point[0], mid.point[1]], yaw: Math.atan2(a.point[1] - b.point[1], b.point[0] - a.point[0]),
      base, top, floor: Math.min(surface, field),
    };
  });
}

/** Оставляем продольные части исходного края, которые сохранились после Clipper.
 * Поперечные рёбра отсечения у города и чужого перекрёстка бордюр не получают. */
function visibleRuns(edge: readonly EdgePoint[], clipped: MultiPolygon): EdgePoint[][] {
  const runs: EdgePoint[][] = [];
  let run: EdgePoint[] = [];
  for (let i = 1; i < edge.length; i++) {
    const a = edge[i - 1], b = edge[i];
    const d = delta(a.point, b.point);
    const length = Math.hypot(...d);
    if (length <= EPS) continue;
    const intervals: [number, number][] = [];
    for (const polygon of clipped) for (const ring of polygon) for (let j = 0; j < ring.length; j++) {
      const e = delta(a.point, ring[j]);
      const f = delta(a.point, ring[(j + 1) % ring.length]);
      if (Math.abs(cross(d, e)) > EPS * length || Math.abs(cross(d, f)) > EPS * length) continue;
      const t = dot(d, e) / (length * length);
      const u = dot(d, f) / (length * length);
      const start = Math.max(0, Math.min(t, u));
      const end = Math.min(1, Math.max(t, u));
      if ((end - start) * length > EPS) intervals.push([start, end]);
    }
    intervals.sort(([a], [b]) => a - b);
    const merged: [number, number][] = [];
    for (const interval of intervals) {
      const previous = last(merged);
      if (previous && interval[0] <= previous[1] + EPS / length) previous[1] = Math.max(previous[1], interval[1]);
      else merged.push(interval);
    }
    for (const [start, end] of merged) {
      const first = interpolate(a, b, start * length < EPS ? 0 : start);
      if (!run.length || !same(last(run).point, first.point)) {
        run = [first];
        runs.push(run);
      }
      run.push(interpolate(a, b, (1 - end) * length < EPS ? 1 : end));
    }
  }
  return runs;
}

function onBorder([x, z]: Point): boolean {
  return Math.abs(Math.max(Math.abs(x), Math.abs(z)) - HALF) < EPS;
}

export function buildTileRoadCurbs(
  geometry: TileGeometryResult, mesh: MeshParams, width: number, params: RoadCurbParams, seed: string,
) {
  const roads = new Map<string, RoadCurbSegment>();
  const junctionBlocks: CurbBlock[] = [];
  const { decorations, tessellation, clipping, monastery } = geometry;
  const field = mesh.baseHeight + mesh.heights.field;
  const roadY = mesh.baseHeight + mesh.heights.road;
  for (const [id, line] of tessellation.lines) {
    const polygon = clipping.clippedLines.get(id);
    if (!polygon) continue;
    const cuts = decorations.junctionCuts.get(id) ?? [];
    const [from, to] = roadSectionRange(line, cuts);
    if (to <= from) continue;
    const center = line.center.slice(from, to + 1);
    const arc = arcLengths(center);
    const length = last(arc);
    if (length <= EPS) continue;
    const ring = polygon[0][0];
    const unclipped = polygon.length === 1 && polygon[0].length === 1 && ring.length === 2 * center.length &&
      ring.every((point, i) => point === (i < center.length ? line.left[from + i] : line.right[to - (i - center.length)]));
    const sides = [line.left, line.right].map(side => {
      const edge = side.slice(from, to + 1).map((point, i) => ({
        point, axis: arc[i], outward: unit(delta(center[i], point)),
      }));
      return { edge, runs: unclipped ? [edge] : visibleRuns(edge, polygon) };
    });
    const runs = sides.flatMap(({ runs }) => runs);
    const start = runs.length ? Math.min(...runs.map(run => run[0].axis)) : 0;
    const end = runs.length ? Math.max(...runs.map(run => last(run).axis)) : length;
    const at = (distance: number): Point => {
      const i = arc.findIndex(value => value >= distance);
      if (i <= 0) return center[0];
      return lerp(center[i - 1], center[i], (distance - arc[i - 1]) / (arc[i] - arc[i - 1]));
    };
    const blocks = params.enabled ? sides.flatMap(({ edge, runs }, sideIndex) =>
      runs.flatMap((run, index) => {
        // У порта и поперечника перекрёстка оставляем ровно ползазора.
        // У ворот и порога заканчиваем кладку раньше, чтобы сохранить проход.
        const trim = ({ point }: EdgePoint, start: boolean) => {
          if (same(point, edge[start ? 0 : edge.length - 1].point)) {
            if (cuts.some(cut => cut.atStart === start) || onBorder(point)) return 0;
            return monastery ? width * 0.2 : width * 0.1;
          }
          return width * 0.25;
        };
        return curbBlocks(run, width, params, `${seed}:${id}:${sideIndex}:${index}`, sideIndex,
          roadY, field, trim(run[0], true), trim(last(run), false))
          .map(block => ({ ...block, axis: block.axis - start }));
      })) : [];
    // У каждой пары краёв один продольный индекс. Для вершин булевого
    // среза проецируем точку на ближайшее продольное ребро или сечение.
    const axisAt = (point: Point) => {
      let nearest = Infinity, along = start;
      const sample = (a: Point, b: Point, from: number, to: number) => {
        const d = delta(a, b);
        const t = Math.max(0, Math.min(1, dot(delta(a, point), d) / (dot(d, d) || 1)));
        const error = distance(lerp(a, b, t), point);
        if (error < nearest) {
          nearest = error;
          along = from + (to - from) * t;
        }
      };
      for (let i = 0; i < center.length; i++) {
        const a = sides[0].edge[i].point, b = sides[1].edge[i].point;
        sample(a, b, arc[i], arc[i]);
        if (i > 0) {
          sample(sides[0].edge[i - 1].point, a, arc[i - 1], arc[i]);
          sample(sides[1].edge[i - 1].point, b, arc[i - 1], arc[i]);
        }
      }
      return Math.max(0, Math.min(end - start, along - start));
    };
    roads.set(id, { blocks, ends: [at(start), at(end)], length: end - start, width, axisAt });
  }

  decorations.junctionRings.forEach((source, junctionIndex) => {
    const junction = decorations.junctions[junctionIndex];
    if (!params.enabled || !junction || junction.cuts.length < 3) return;
    const ring = same(source[0], last(source)) ? source.slice(0, -1) : source;
    const cuts = junction.cuts.map(({ roadId, index }) => {
      const line = tessellation.lines.get(roadId)!;
      return [line.left[index], line.right[index]] as const;
    });
    const next = (index: number) => (index + 1) % ring.length;
    // У срезов уже есть две точные вершины в тесселированном кольце.
    // Разрываем кольцо по этим рёбрам, а сечения у въездов разворачиваем
    // параллельно сечениям дороги, чтобы продолжить обе линии кладки.
    const openings = ring.map((a, i) => cuts.find(([l, r]) =>
      (same(a, l) && same(ring[next(i)], r)) || (same(a, r) && same(ring[next(i)], l))));
    const sign = ring.reduce((area, a, i) => area + cross(a, ring[next(i)]), 0) > 0 ? -1 : 1;
    const normal = (a: Point, b: Point): Point => {
      const [x, z] = unit(delta(a, b));
      return [-z * sign, x * sign];
    };
    openings.forEach((opening, index) => {
      if (!opening) return;
      const edge: EdgePoint[] = [];
      for (let i = next(index); i !== index; i = next(i)) {
        const point = ring[i];
        const prev = ring[(i + ring.length - 1) % ring.length];
        const following = ring[next(i)];
        const a = normal(prev, point), b = normal(point, following);
        const miter = unit([a[0] + b[0], a[1] + b[1]]);
        const scale = 1 / Math.max(0.7, dot(miter, b));
        const outward: Point = i === next(index) ? unit(delta(prev, point))
          : openings[i] ? unit(delta(following, point)) : [miter[0] * scale, miter[1] * scale];
        edge.push({ point, outward, axis: 0 });
        if (openings[i]) break;
      }
      if (edge.length > 1) junctionBlocks.push(...curbBlocks(
        edge, width, params, `${seed}:junction:${junctionIndex}:${index}`, 0, mesh.baseHeight + mesh.heights.road, field,
      ));
    });
  });
  return { roads, junctionBlocks };
}

/** Индексирует грани по секциям камня. У общего ребра смежных граней разные
 * нормали, поэтому каждая плоская грань переиспользует собственные вершины. */
export function buildCurbMesh<T extends { block: CurbBlock }>(
  blocks: readonly T[], toWorld: (site: T, point: Point) => Point,
) {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const paintParts: MeshPaintPart[] = [];
  const vertexEnds: number[] = [];
  const face = (points: Vec3[], reverse: boolean) => {
    if (reverse) points.reverse();
    const [a, b, c] = points;
    const x = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
    const y = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    const z = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const length = Math.hypot(x, y, z);
    if (length < 1e-8) return;
    const start = positions.length / 3;
    for (const point of points) {
      positions.push(...point);
      normals.push(x / length, y / length, z / length);
    }
    for (let i = 1; i < points.length - 1; i++) indices.push(start, start + i, start + i + 1);
  };
  for (const site of blocks) {
    const { block } = site;
    const firstVertex = positions.length / 3;
    const half = block.width / 2;
    const profile: readonly [number, number][] = [
      [-half, block.base], [half, block.base], [half, block.top], [-half, block.top],
    ];
    const sections = block.sections.map(({ point, outward }) => profile.map(([offset, y]): Vec3 => {
      const [x, z] = toWorld(site, [point[0] + offset * outward[0], point[1] + offset * outward[1]]);
      return [x, y, z];
    }));
    const reverse = cross(delta(block.sections[0].point, block.sections[1].point), block.sections[0].outward) < 0;
    face([...sections[0]], reverse);
    face([...last(sections)], !reverse);
    for (let i = 1; i < sections.length; i++) for (let j = 0; j < profile.length; j++) {
      const k = (j + 1) % profile.length;
      face([sections[i - 1][j], sections[i][j], sections[i][k], sections[i - 1][k]], reverse);
    }
    vertexEnds.push(positions.length / 3);
    paintParts.push({ seed: block.seed, surface: 'stone', firstVertex, vertexCount: positions.length / 3 - firstVertex });
  }
  const mesh: TileMeshData = {
    positions: new Float32Array(positions), normals: new Float32Array(normals), indices: new Uint32Array(indices),
    groups: [], paintParts,
    stats: { vertices: positions.length / 3, triangles: indices.length / 3, topTriangles: 0, wallQuads: 0, maxTopDeviation: 0, skippedBoundaryEdges: 0 },
  };
  return { mesh, vertexEnds };
}
