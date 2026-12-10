/** Общий временной бюджет строительства и золотистой волны в игре и предпросмотре. */
import { ANIMATION_TIMING } from '@fiefdom/shared/game/animationTiming';
import { resolveTownAnimation, type TownAnimationParams } from '@/geometry/city/town/townParams';
import { cellKey } from '../board/boardMath';
import { resolveCompletionRenderParams, resolveMonasteryRenderParams, type CompletionRenderParams } from '../config/renderParams';

export function createCompletionClock(startTime?: number, end: number = ANIMATION_TIMING.regionMs) {
  const start = startTime !== undefined && Number.isFinite(startTime) ? startTime : undefined;
  const limit = Number.isFinite(end) ? Math.max(0, end) : ANIMATION_TIMING.regionMs;
  const initialElapsed = () => start === undefined ? 0 : Math.max(0, Math.min(limit, Date.now() - start));
  let elapsed = initialElapsed();
  let previousFrame: number | undefined;
  return {
    initialElapsed,
    readElapsed: () => elapsed,
    elapsedAt(frame: number, delta: number) {
      if (frame === previousFrame) return elapsed;
      if (start !== undefined) elapsed = initialElapsed();
      // Первый кадр предпросмотра нулевой, а пауза на компиляцию шейдера
      // не должна съедать начало волны на следующем кадре.
      else if (previousFrame !== undefined && Number.isFinite(delta) && delta > 0) {
        elapsed = Math.min(limit, elapsed + Math.min(delta, 0.1) * 1000);
      }
      previousFrame = frame;
      return elapsed;
    },
  };
}

export type CompletionClock = ReturnType<typeof createCompletionClock>;

export function townCompletionTiming(animation: TownAnimationParams) {
  const { startDelay, riseFraction, stagger } = resolveTownAnimation(animation);
  const budget = ANIMATION_TIMING.regionMs;
  const delay = budget * startDelay;
  // Задержка и рост допустимы по отдельности, но могут выходить за бюджет в сумме.
  // Сокращаем рост вместе с растяжением волны, чтобы дома и подсветка шли в одном темпе.
  const rise = Math.min(budget * riseFraction, budget - delay);
  return { delay, rise, stagger, spread: rise * stagger };
}

export function cityPulseTiming(animation: TownAnimationParams, params: CompletionRenderParams, distance: number) {
  const { delay, spread } = townCompletionTiming(animation);
  const { city, pulseMs } = resolveCompletionRenderParams(params);
  const lead = Math.min(city.leadMs, pulseMs - 1);
  const start = Math.max(0, delay - lead);
  const duration = Math.min(pulseMs, ANIMATION_TIMING.regionMs - start);
  const delayPerUnit = Number.isFinite(distance) && distance > 0 ? spread / Math.max(1, distance) : 0;
  return { start, delayPerUnit, duration, last: ANIMATION_TIMING.regionMs - duration };
}

export function monasteryPulseTiming(params: CompletionRenderParams['monastery'], budget: number = ANIMATION_TIMING.regionMs) {
  const { waveDelayMs, tileDurationMs } = resolveMonasteryRenderParams(params);
  const regionMs = ANIMATION_TIMING.regionMs;
  // Даже при нулевом запросе оставляем одну миллисекунду, чтобы импульс сохранял форму.
  const available = Number.isFinite(budget) ? Math.min(regionMs, Math.max(1, budget)) : regionMs;
  const scale = Math.min(1, available / (waveDelayMs * Math.SQRT2 + tileDurationMs));
  return { delayPerTile: waveDelayMs * scale, duration: tileDurationMs * scale };
}

export function monasteryCompletionArea(
  board: { has(key: string): boolean }, x: number, y: number,
) {
  const cells: { key: string; x: number; y: number; distance: number }[] = [];
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const key = cellKey(x + dx, y + dy);
      if (board.has(key)) cells.push({ key, x: x + dx, y: y + dy, distance: Math.hypot(dx, dy) });
    }
  }
  return cells;
}

// Симметричная фаза позволяет взять максимум нескольких импульсов
// до сглаживания. Монотонный smoothstep применяется ко всем типам в шейдере.
export function pulsePhase(elapsed: number, duration: number) {
  if (!(elapsed > 0 && elapsed < duration) || !Number.isFinite(duration)) return 0;
  return 1 - Math.abs(2 * (elapsed / duration) - 1);
}
