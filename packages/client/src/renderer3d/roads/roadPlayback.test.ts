/** Проверяет совпадение фронтов покрытия, подсветки и кладки дорожного региона. */
import { expect, it } from 'vitest';
import { getBundle } from '@/assets/tileGeometry';
import { ANIMATION_TIMING } from '@fiefdom/shared/game/animationTiming';
import { roadWaveDistances } from '@/geometry/tile/roads/roadWave';
import { RENDER_PARAMS } from '../config/renderParams';
import { getWave } from './roadPlayback';

it('совмещает задержки покрытия и камней внутри сегментов и на стыках кольца', () => {
  const segment = [...getBundle('tile_FRRF')!.roadCurbs!.values()][0];
  const segments = [
    { tileKey: '0,0', col: 0, row: 0, rotation: 0, ports: [4, 7] },
    { tileKey: '1,0', col: 1, row: 0, rotation: 90, ports: [7, 10] },
    { tileKey: '1,1', col: 1, row: 1, rotation: 180, ports: [10, 1] },
    { tileKey: '0,1', col: 0, row: 1, rotation: 270, ports: [1, 4] },
  ].map(site => ({ ...site, segment }));
  const wave = getWave(segments, { source: '0,0', replay: 0 }, RENDER_PARAMS.roads);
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

it('опережает кладку в обе стороны от середины замыкающего тайла', () => {
  const segment = [...getBundle('tile_RFRF')!.roadCurbs!.values()][0];
  const segments = [-1, 0, 1].map(col => ({
    tileKey: `${col},0`, col, row: 0, rotation: 90, ports: [4, 10], segment,
  }));
  const { roads, completion } = RENDER_PARAMS;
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
  const segment = [...getBundle('tile_RFRF')!.roadCurbs!.values()][0];
  const segments = Array.from({ length: 40 }, (_, col) => ({
    tileKey: `${col},0`, col, row: 0, rotation: 90, ports: [4, 10], segment,
  }));
  const { roads, completion } = RENDER_PARAMS;
  const wave = getWave(segments, { source: '0,0', replay: 0 }, {
    ...roads, buildFraction: 1, maxSpreadMs: 2500, riseMs: 650,
  }, { ...completion, pulseMs: 1000 });
  expect(wave.pulseEnd).toBe(ANIMATION_TIMING.regionMs);
  expect(wave.end + completion.road.leadMs).toBeLessThan(wave.pulseEnd);
  expect(wave.surface[39][0] * wave.rise).toBeGreaterThan(wave.surface[20][0] * wave.rise);
});
