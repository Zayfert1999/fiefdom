/** Общая фаза строительства для покрытия, камней и столбиков одного дорожного региона. */
import { ANIMATION_TIMING } from '@fiefdom/shared/game/animationTiming';
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import { roadWaveDistances, type RoadWaveSegment } from '@/geometry/tile/roads/roadWave';
import type { RoadRenderParams } from '../config/renderParams';

export type RoadRenderSegment = RoadWaveSegment & { readonly featureId: string };
export type RoadAnimation = { readonly source: string } & (
  { readonly start: number; readonly replay?: never } | { readonly replay: number; readonly start?: never }
);

export function getWave(segments: readonly RoadWaveSegment[], animation: RoadAnimation, params: RoadRenderParams) {
  const distanceOf = roadWaveDistances(segments, animation.source);
  const distances = segments.map(({ segment, tileKey }, index) => {
    const length = segment.length;
    const first = distanceOf(index, 0), last = distanceOf(index, length);
    const source = tileKey === animation.source;
    const travel = !source && first === 0 && last === 0 && distanceOf(index, length / 2) === 0 ? 0 : length;
    // Максимум кратчайшего пути находится на одном из концов либо там,
    // где встречаются фронты. На исходном сегменте образуются две половины.
    const max = source
      ? Math.max(first, last, (length / 2 + first) / 2, (length / 2 + last) / 2)
      : (first + last + travel) / 2;
    return { first, last, travel, source, max };
  });
  const farthest = distances.reduce((max, distance) => Math.max(max, distance.max), 0);
  const budget = ANIMATION_TIMING.regionMs * params.buildFraction;
  const rise = Math.min(params.riseMs, budget);
  const spreadLimit = Math.min(params.maxSpreadMs, budget - rise);
  const spread = farthest > 0
    ? Math.min(spreadLimit, Math.max(params.minSpreadMs, farthest / (4 * TILE_SIZE) * budget))
    : 0;
  const scale = farthest > 0 ? spread / farthest : 0;
  const end = spread + rise;
  const start = animation.start;
  const initialElapsed = () => start === undefined ? 0 : Math.max(0, Math.min(end, Date.now() - start));
  let elapsed = initialElapsed();
  let previousFrame: number | undefined;
  return {
    stoneTimes: segments.flatMap(({ segment }, index) => segment.blocks.map(block => distanceOf(index, block.axis) * scale)),
    surface: distances.map(({ first, last, travel, source }): readonly [number, number, number] =>
      [first * scale / rise, last * scale / rise, travel * scale / rise * (source ? -1 : 1)]),
    rise, end, initialElapsed,
    elapsedAt(frame: number, delta: number) {
      if (frame === previousFrame) return elapsed;
      if (start !== undefined) elapsed = initialElapsed();
      // Первый кадр предпросмотра остаётся начальным даже при компиляции шейдера.
      else if (previousFrame !== undefined) elapsed = Math.min(end, elapsed + Math.min(delta, 0.1) * 1000);
      previousFrame = frame;
      return elapsed;
    },
  };
}

export type Wave = ReturnType<typeof getWave>;
export type RoadSurfaceState = { readonly wave: Wave; readonly index: number } | 'complete';
export type RoadSurfaceStates = ReadonlyMap<string, RoadSurfaceState>;

export function roadSurfaceStates(roads: readonly {
  segments: readonly RoadRenderSegment[]; wave?: Wave;
}[]): RoadSurfaceStates {
  const states = new Map<string, RoadSurfaceState>();
  for (const { segments, wave } of roads) segments.forEach(({ tileKey, featureId }, index) => {
    states.set(`${tileKey}:${featureId}`, wave ? { wave, index } : 'complete');
  });
  return states;
}
