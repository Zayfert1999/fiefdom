/** Вычисляет продольную фазу волны по портам уже известного дорожного региона. */
import { getPortSide, getSidePorts, getStitchedPort, NEIGHBOR_OFFSETS } from '@fiefdom/shared/game/portUtils';
import type { Port } from '@fiefdom/shared/game/types';
import { tileToWorld } from '../../regions/regionStitch';
import { HALF } from '../generators/sides';
import type { RoadCurbSegment } from './roadCurbs';

export interface RoadWaveSegment {
  readonly tileKey: string;
  readonly col: number;
  readonly row: number;
  readonly rotation: number;
  /** Порты расставленной дорожной фичи уже повёрнуты в координаты доски. */
  readonly ports: readonly Port[];
  readonly segment: RoadCurbSegment;
}

export function roadWaveDistances(segments: readonly RoadWaveSegment[], source: string) {
  const ports = new Map<string, number>();
  const links: { to: number; length: number }[][] = [];
  const distances = new Float64Array(segments.length * 2).fill(Infinity);
  const sources = new Set<number>();
  const keyOf = (col: number, row: number, port: Port) => `${col},${row}:${port}`;
  segments.forEach(({ tileKey, col, row, rotation, ports: featurePorts, segment }, index) => {
    const start = index * 2, end = start + 1;
    links.push([{ to: end, length: segment.length }], [{ to: start, length: segment.length }]);
    if (tileKey === source) {
      distances[start] = distances[end] = segment.length / 2;
      sources.add(index);
    }
    for (const port of featurePorts) {
      const direction = getPortSide(port);
      if (port !== getSidePorts(direction)[1]) continue;
      const { dx, dy } = NEIGHBOR_OFFSETS[direction];
      const [x, z] = [dx * HALF, dy * HALF];
      const offsets = segment.ends.map(([px, pz]) => {
        const [wx, wz] = tileToWorld(0, 0, rotation, px, pz);
        return Math.hypot(wx - x, wz - z);
      });
      ports.set(keyOf(col, row, port), offsets[0] <= offsets[1] ? start : end);
    }
  });
  for (const { col, row, ports: featurePorts } of segments) for (const port of featurePorts) {
    const from = ports.get(keyOf(col, row, port));
    if (from === undefined) continue;
    const { dx, dy } = NEIGHBOR_OFFSETS[getPortSide(port)];
    const to = ports.get(keyOf(col + dx, row + dy, getStitchedPort(port)));
    if (to !== undefined) links[from].push({ to, length: 0 });
  }
  // Дейкстра сразу от всех середин на замыкающем тайле. У региона максимум
  // два узла на сегмент; простой линейный поиск минимума выполняется только
  // в начале анимации. Кольцо посещается один раз с каждой стороны.
  const visited = new Uint8Array(links.length);
  for (let step = 0; step < links.length; step++) {
    let node = -1;
    let best = Infinity;
    distances.forEach((distance, index) => {
      if (!visited[index] && distance < best) {
        node = index;
        best = distance;
      }
    });
    if (node < 0) break;
    visited[node] = 1;
    for (const { to, length } of links[node]) distances[to] = Math.min(distances[to], best + length);
  }
  return (index: number, axis: number) => {
    const length = segments[index].segment.length;
    const distance = Math.min(
      distances[index * 2] + axis,
      distances[index * 2 + 1] + length - axis,
      sources.has(index) ? Math.abs(axis - length / 2) : Infinity,
    );
    return Number.isFinite(distance) ? distance : 0;
  };
}
