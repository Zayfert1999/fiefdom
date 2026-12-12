/** Проверяет временной бюджет дорожного фронта и наборы состояний покрытия и подсветки. */
import { expect, it } from 'vitest';
import { getTemplateBundle } from '@/assets/tileGeometry';
import { ANIMATION_TIMING } from '@fiefdom/shared/game/animationTiming';
import { roadWaveDistances } from '@/geometry/tile/roads/roadWave';
import { RENDER_PARAMS } from '../config/renderParams';
import { getWave, roadCompletionStates, roadSurfaceStates } from './roadPlayback';

it('совмещает задержки покрытия и камней внутри сегментов и на стыках кольца', () => {
  const segment = [...getTemplateBundle('tile_FRRF')!.roadCurbs!.values()][0];
  const segments = [
    { tileKey: '0,0', col: 0, row: 0, rotation: 0, ports: [4, 7] },
    { tileKey: '1,0', col: 1, row: 0, rotation: 90, ports: [7, 10] },
    { tileKey: '1,1', col: 1, row: 1, rotation: 180, ports: [10, 1] },
    { tileKey: '0,1', col: 0, row: 1, rotation: 270, ports: [1, 4] },
  ].map(site => ({ ...site, segment }));
  const wave = getWave(segments, { source: '0,0', replay: 0 }, RENDER_PARAMS.effects.completion.road);
  const evaluate = (index: number, x: number) => {
    const [first, last, signedTravel] = wave.surface[index];
    const travel = Math.abs(signedTravel);
    return wave.rise * Math.min(first + travel * x, last + travel * (1 - x),
      signedTravel < 0 ? travel * Math.abs(x - 0.5) : Infinity);
  };
  let stone = 0;
  segments.forEach((_, index) => {
    for (const block of segment.blocks) expect(evaluate(index, block.axis / segment.length)).toBeCloseTo(wave.stoneTimes[stone++]);
  });
  expect(evaluate(0, 0.5)).toBe(0);
  expect(evaluate(0, 1)).toBeCloseTo(evaluate(1, 0));
  expect(evaluate(2, 0.5)).toBeGreaterThan(evaluate(2, 0));
  expect(evaluate(2, 0.5) + wave.rise).toBeCloseTo(wave.end);
  const distanceOf = roadWaveDistances(segments, '0,0');
  expect(distanceOf(2, 0)).toBeCloseTo(distanceOf(2, segment.length));
});

it.each([
  [0.2, 650, 80, 400],
  [0.4, 320, 100, 50],
  [1, 80, 360, 0],
])('ограничивает фазы при бюджете %s, росте %s, импульсе %s и опережении %s', (buildFraction, riseMs, pulseMs, leadMs) => {
  const { completion } = RENDER_PARAMS.effects;
  const roads = completion.road;
  const segment = [...getTemplateBundle('tile_RFRF')!.roadCurbs!.values()][0];
  const wave = getWave([{ tileKey: '0,0', col: 0, row: 0, rotation: 0, ports: [1, 7], segment }],
    { source: '0,0', replay: 0 }, { ...roads, buildFraction, riseMs, leadMs, minSpreadMs: 0, maxSpreadMs: 0 },
    { ...completion, pulseMs });
  expect(wave.rise).toBeGreaterThan(0);
  expect(wave.end).toBe(wave.rise);
  expect(wave.pulseMs).toBeGreaterThan(0);
  expect(wave.pulseEnd).toBeLessThanOrEqual(ANIMATION_TIMING.regionMs);
  expect([...wave.surface.flat(), ...wave.stoneTimes, wave.end].every(Number.isFinite)).toBe(true);

  wave.elapsedAt(0, 0);
  const frames = Array.from({ length: 60 }, (_, i) => {
    const build = wave.elapsedAt(i + 1, 0.02);
    return { build, elapsed: wave.clock.readElapsed() };
  });
  expect(frames.find(frame => frame.build > 0)!.elapsed).toBeLessThanOrEqual(wave.pulseMs + 20);
  const last = frames[frames.length - 1];
  expect(last.build).toBe(wave.end);
  expect(last.elapsed).toBeLessThanOrEqual(ANIMATION_TIMING.regionMs);
});

it('передаёт в подсветку только активную дорогу и сохраняет готовое покрытие между повторами', () => {
  const [straight] = getTemplateBundle('tile_RFRF')!.roadCurbs!.values();
  const segment = { ...straight, length: 0, blocks: [] };
  const first = { tileKey: '0,0', col: 0, row: 0, rotation: 0, ports: [], featureId: 'road', segment };
  const second = { ...first, tileKey: '1,0', col: 1 };
  const past = { segments: [first] };
  const settled = { segments: [second] };
  expect(roadCompletionStates([past, settled]).size).toBe(0);
  expect(roadSurfaceStates([past, settled], true).get('1,0:road')).toBe('complete');
  for (const replay of [1, 2]) {
    const wave = getWave(settled.segments, { source: '1,0', replay }, RENDER_PARAMS.effects.completion.road);
    expect(wave.surface[0].map(Math.abs)).toEqual([0, 0, 0]);
    const active = { ...settled, wave };
    expect([...roadCompletionStates([past, active])]).toEqual([['1,0:road', { wave, index: 0 }]]);
    expect(roadSurfaceStates([past, active], true).get('0,0:road')).toBe('complete');
    expect(roadSurfaceStates([past, active], true).get('1,0:road')).toEqual({ wave, index: 0 });
    expect([...roadSurfaceStates([past, active], false)]).toEqual([['0,0:road', 'complete'], ['1,0:road', 'complete']]);
    expect(roadCompletionStates([past, settled]).size).toBe(0);
  }
});

it('опережает кладку в обе стороны от середины замыкающего тайла', () => {
  const segment = [...getTemplateBundle('tile_RFRF')!.roadCurbs!.values()][0];
  const segments = [-1, 0, 1].map(col => ({
    tileKey: `${col},0`, col, row: 0, rotation: 90, ports: [4, 10], segment,
  }));
  const { completion } = RENDER_PARAMS.effects;
  const roads = completion.road;
  const wave = getWave(segments, { source: '0,0', replay: 0 }, roads, completion);
  const delayAt = (index: number, axis: number) => {
    const [first, last, signedTravel] = wave.surface[index];
    const travel = Math.abs(signedTravel);
    return wave.rise * Math.min(first + travel * axis, last + travel * (1 - axis),
      signedTravel < 0 ? travel * Math.abs(axis - 0.5) : Infinity);
  };
  expect(delayAt(1, 0.5)).toBe(0);
  expect(delayAt(0, 0.5)).toBeGreaterThan(delayAt(1, 0));
  expect(delayAt(2, 0.5)).toBeGreaterThan(delayAt(1, 1));
  expect(wave.elapsedAt(0, 1)).toBe(0);
  expect(wave.clock.elapsedAt(1, 0.1)).toBe(100);
  expect(wave.elapsedAt(1, 0.1)).toBe(0);
  expect(wave.elapsedAt(2, 0.05)).toBeCloseTo(150 - completion.road.leadMs);
  expect(wave.pulseEnd).toBeLessThanOrEqual(ANIMATION_TIMING.regionMs);
});

it('удерживает хвост волны длинной дороги в бюджете региона', () => {
  const segment = [...getTemplateBundle('tile_RFRF')!.roadCurbs!.values()][0];
  const segments = Array.from({ length: 40 }, (_, col) => ({
    tileKey: `${col},0`, col, row: 0, rotation: 90, ports: [4, 10], segment,
  }));
  const { completion } = RENDER_PARAMS.effects;
  const roads = completion.road;
  const wave = getWave(segments, { source: '0,0', replay: 0 }, {
    ...roads, buildFraction: 1, maxSpreadMs: 2500, riseMs: 650,
  }, { ...completion, pulseMs: 1000 });
  expect(wave.pulseEnd).toBe(ANIMATION_TIMING.regionMs);
  expect(wave.end + completion.road.leadMs).toBeLessThan(wave.pulseEnd);
  expect(wave.surface[39][0] * wave.rise).toBeGreaterThan(wave.surface[20][0] * wave.rise);
});
