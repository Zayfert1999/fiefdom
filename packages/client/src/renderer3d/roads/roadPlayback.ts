/** Общий фронт дорожного строительства и отдельные состояния покрытия и подсветки. */
import { ANIMATION_TIMING } from '@fiefdom/shared/game/animationTiming';
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import { roadWaveDistances, type RoadWaveSegment } from '@/geometry/tile/roads/roadWave';
import {
  RENDER_PARAMS, type CompletionRenderParams, type RoadRenderParams,
} from '../config/renderParams';
import { createCompletionClock } from '../overlays/completionTiming';

export type RoadRenderSegment = RoadWaveSegment & { readonly featureId: string };
export type RoadAnimation = { readonly source: string } & (
  { readonly start: number; readonly replay?: never } | { readonly replay: number; readonly start?: never }
);

export function getWave(
  segments: readonly RoadWaveSegment[], animation: RoadAnimation, params: RoadRenderParams,
  completion: CompletionRenderParams = RENDER_PARAMS.effects.completion,
) {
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
  const road = params;
  const effect = completion;
  const total = ANIMATION_TIMING.regionMs;
  const budget = total * road.buildFraction;
  const pulseMs = Math.min(effect.pulseMs, total);
  // Сначала резервируем время на импульс и подъём. Если профиль слишком
  // короткий, уменьшаем опережение, чтобы подъём успел начаться до затухания.
  const lead = Math.min(road.leadMs, pulseMs - 1);
  const rise = Math.min(road.riseMs, budget, total - lead);
  const tail = Math.max(pulseMs, lead + rise);
  const spreadLimit = Math.min(road.maxSpreadMs, budget - rise, total - tail);
  const spread = farthest > 0
    ? Math.min(spreadLimit, Math.max(road.minSpreadMs, farthest / (4 * TILE_SIZE) * budget))
    : 0;
  const scale = farthest > 0 ? spread / farthest : 0;
  const end = spread + rise;
  const clock = createCompletionClock(animation.start, spread + tail);
  const buildElapsed = (elapsed: number) => Math.max(0, Math.min(end, elapsed - lead));
  return {
    stoneTimes: segments.flatMap(({ segment }, index) => segment.blocks.map(block => distanceOf(index, block.axis) * scale)),
    surface: distances.map(({ first, last, travel, source }): readonly [number, number, number] =>
      [first * scale / rise, last * scale / rise, travel * scale / rise * (source ? -1 : 1)]),
    rise, end, pulseMs, pulseEnd: spread + pulseMs, clock,
    initialElapsed: () => buildElapsed(clock.initialElapsed()),
    elapsedAt(frame: number, delta: number) {
      return buildElapsed(clock.elapsedAt(frame, delta));
    },
  };
}

export type Wave = ReturnType<typeof getWave>;
export type ActiveRoadSurface = { readonly wave: Wave; readonly index: number };
export type RoadSurfaceState = ActiveRoadSurface | 'complete';
export type RoadSurfaceStates = ReadonlyMap<string, RoadSurfaceState>;
export type RoadCompletionStates = ReadonlyMap<string, ActiveRoadSurface>;

type RoadPlayback = { segments: readonly RoadRenderSegment[]; wave?: Wave };

/** Покрытие сразу завершено при выключенной волне строительства. Подсветка читает её тайминг отдельно. */
export function roadSurfaceStates(roads: readonly RoadPlayback[], waveEnabled: boolean): RoadSurfaceStates {
  const states = new Map<string, RoadSurfaceState>();
  for (const { segments, wave } of roads) segments.forEach(({ tileKey, featureId }, index) => {
    states.set(`${tileKey}:${featureId}`, waveEnabled && wave ? { wave, index } : 'complete');
  });
  return states;
}

export function roadCompletionStates(roads: readonly RoadPlayback[]): RoadCompletionStates {
  const states = new Map<string, ActiveRoadSurface>();
  for (const { segments, wave } of roads) {
    if (!wave) continue;
    segments.forEach(({ tileKey, featureId }, index) => states.set(`${tileKey}:${featureId}`, { wave, index }));
  }
  return states;
}
