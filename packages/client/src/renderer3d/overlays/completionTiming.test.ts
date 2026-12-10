/** Проверяет очередность волн, защиту временного бюджета и неизменность штатных фаз. */
import { describe, expect, it } from 'vitest';
import { ANIMATION_TIMING } from '@fiefdom/shared/game/animationTiming';
import { DEFAULT_TOWN_PARAMS, townHouseGrowth } from '@/geometry/city/town/townParams';
import { RENDER_PARAMS } from '../config/renderParams';
import {
  cityPulseTiming, createCompletionClock, monasteryCompletionArea, monasteryPulseTiming, pulsePhase, townCompletionTiming,
} from './completionTiming';

describe('золотистая волна завершения', () => {
  const params = RENDER_PARAMS.completion;

  it('сохраняет только существующие клетки в квадрате 3×3 вокруг монастыря', () => {
    const board = new Set(['-3,4', '-3,3', '-2,5', '-3,2', '-1,4']);
    const area = monasteryCompletionArea(board, -3, 4);
    board.add('-4,4');
    expect(area.map(({ key, distance }) => [key, distance])).toEqual([
      ['-3,3', 1], ['-3,4', 0], ['-2,5', Math.SQRT2],
    ]);
    expect(monasteryCompletionArea(new Set(['-3,4']), -3, 4)).toHaveLength(1);
    const nine = new Set(Array.from({ length: 9 }, (_, i) => `${i % 3 - 1},${Math.floor(i / 3) - 1}`));
    const distances = monasteryCompletionArea(nine, 0, 0).map(cell => cell.distance);
    expect(distances.filter(value => value === 0)).toHaveLength(1);
    expect(distances.filter(value => value === 1)).toHaveLength(4);
    expect(distances.filter(value => value === Math.SQRT2)).toHaveLength(4);
  });

  it('сжимает импульс и задержки монастыря в одинаковой пропорции', () => {
    const normal = monasteryPulseTiming(params.monastery);
    expect(normal).toEqual({ delayPerTile: 280, duration: 750 });
    const shortened = monasteryPulseTiming(params.monastery, 600);
    expect(shortened.delayPerTile * Math.SQRT2 + shortened.duration).toBeCloseTo(600);
    expect(shortened.delayPerTile / shortened.duration).toBeCloseTo(normal.delayPerTile / normal.duration);
  });

  it('ведёт городской фронт с той же задержкой по расстоянию, что и рост домов', () => {
    const animation = DEFAULT_TOWN_PARAMS.animation;
    const timing = townCompletionTiming(animation);
    const city = cityPulseTiming(animation, params, 100);
    for (const distance of [0, 0.4, 1]) {
      const buildAt = timing.delay + distance * timing.spread;
      const highlightAt = city.start + distance * 100 * city.delayPerUnit;
      expect(buildAt - highlightAt).toBeCloseTo(params.city.leadMs);
      expect(townHouseGrowth((buildAt - timing.delay) / timing.rise, distance, animation.stagger)).toBeCloseTo(0);
      expect(pulsePhase(buildAt - highlightAt, city.duration)).toBeGreaterThan(0);
    }
    expect(city.last + city.duration).toBe(ANIMATION_TIMING.regionMs);
  });

  it('сокращает рост домов и задержку фронта в одном бюджете', () => {
    const animation = { ...DEFAULT_TOWN_PARAMS.animation, startDelay: 2, riseFraction: 1, stagger: 0.5 };
    const timing = townCompletionTiming(animation);
    const pulse = cityPulseTiming(animation, { ...params, pulseMs: 0, city: { leadMs: -50 } }, 120);
    expect(timing.delay + timing.rise).toBe(ANIMATION_TIMING.regionMs);
    expect(timing.rise).toBeGreaterThan(0);
    expect(pulse.start).toBe(timing.delay);
    expect(pulse.delayPerUnit * 120).toBeCloseTo(timing.spread);
    expect(pulse.duration).toBeGreaterThan(0);
    expect(pulse.last + pulse.duration).toBe(ANIMATION_TIMING.regionMs);
  });

  it('обрабатывает отрицательное время и нулевой масштаб городской волны', () => {
    const animation = { ...DEFAULT_TOWN_PARAMS.animation, startDelay: -10, riseFraction: 0, stagger: -1 };
    const timing = townCompletionTiming(animation);
    expect(timing.delay).toBe(0);
    expect(timing.rise).toBeGreaterThan(0);
    expect(timing.spread).toBe(0);
    for (const distance of [0, -1, NaN, Infinity]) {
      expect(cityPulseTiming(DEFAULT_TOWN_PARAMS.animation, params, distance).delayPerUnit).toBe(0);
    }
  });

  it('сохраняет городской импульс до начала роста при чрезмерном опережении', () => {
    const animation = DEFAULT_TOWN_PARAMS.animation;
    const { delay } = townCompletionTiming(animation);
    const pulse = cityPulseTiming(animation, { ...params, pulseMs: 0, city: { leadMs: 1e20 } }, 100);
    expect(pulse.start).toBeLessThan(delay);
    expect(pulse.start + pulse.duration).toBeGreaterThan(delay);
  });

  it('сохраняет положительный импульс монастыря при нулевой задержке и тесном бюджете', () => {
    expect(monasteryPulseTiming({ waveDelayMs: 0, tileDurationMs: 0 }, 10)).toEqual({ delayPerTile: 0, duration: 10 });
    const compressed = monasteryPulseTiming({ waveDelayMs: 1e20, tileDurationMs: -20 }, 2);
    expect(compressed.delayPerTile).toBeGreaterThan(0);
    expect(compressed.duration).toBeGreaterThan(0);
    expect(compressed.delayPerTile * Math.SQRT2 + compressed.duration).toBeCloseTo(2);
    expect(monasteryPulseTiming({ waveDelayMs: -1, tileDurationMs: Infinity }, 0)).toEqual({ delayPerTile: 0, duration: 1 });
  });

  it('гасит фазу по краям импульса', () => {
    expect([-20, 0, 20, 40, 60, 80, 100].map(ms => pulsePhase(ms, 80))).toEqual([0, 0, 0.5, 1, 0.5, 0, 0]);
  });

  it('даёт нулевую фазу при некорректной длительности или позиции', () => {
    for (const duration of [0, -1, NaN, Infinity]) expect(pulsePhase(20, duration)).toBe(0);
    for (const elapsed of [NaN, Infinity, -Infinity]) expect(pulsePhase(elapsed, 80)).toBe(0);
  });

  it('оставляет нулевой первый кадр и продвигает общие часы один раз за кадр', () => {
    const clock = createCompletionClock(undefined, 140);
    expect(clock.elapsedAt(1, 1)).toBe(0);
    expect(clock.elapsedAt(2, 1)).toBe(100);
    expect(clock.elapsedAt(2, 1)).toBe(100);
    expect(clock.elapsedAt(3, 0.05)).toBe(140);
    expect(clock.elapsedAt(4, 1)).toBe(140);
  });

  it('сохраняет конечное монотонное время при некорректном значении часов', () => {
    const clock = createCompletionClock(NaN, Infinity);
    expect(clock.elapsedAt(0, NaN)).toBe(0);
    expect(clock.elapsedAt(1, 0.05)).toBe(50);
    expect(clock.elapsedAt(2, -1)).toBe(50);
    expect(clock.elapsedAt(3, Infinity)).toBe(50);
  });
});
