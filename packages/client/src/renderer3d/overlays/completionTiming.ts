/** Время завершения для золотистой волны, строительства и предпросмотра на доске. */
import { ANIMATION_TIMING } from '@fiefdom/shared/game/animationTiming';
import type { TownAnimationParams } from '@/geometry/city/town/townParams';
import { cellKey } from '../board/boardMath';
import type { CompletionRenderParams } from '../config/renderParams';

export function createCompletionClock(startTime?: number, end: number = ANIMATION_TIMING.regionMs) {
  const initialElapsed = () => startTime === undefined ? 0 : Math.max(0, Math.min(end, Date.now() - startTime));
  let elapsed = initialElapsed();
  let previousFrame: number | undefined;
  return {
    initialElapsed,
    readElapsed: () => elapsed,
    elapsedAt(frame: number, delta: number) {
      if (frame === previousFrame) return elapsed;
      if (startTime !== undefined) elapsed = initialElapsed();
      // Первый кадр предпросмотра нулевой, а пауза на компиляцию шейдера
      // не должна съедать начало волны на следующем кадре.
      else if (previousFrame !== undefined) elapsed = Math.min(end, elapsed + Math.min(delta, 0.1) * 1000);
      previousFrame = frame;
      return elapsed;
    },
  };
}

export type CompletionClock = ReturnType<typeof createCompletionClock>;

export function townCompletionTiming(animation: TownAnimationParams) {
  const delay = ANIMATION_TIMING.regionMs * animation.startDelay;
  const rise = ANIMATION_TIMING.regionMs * animation.riseFraction;
  return { delay, rise, spread: rise * animation.stagger };
}

export function cityPulseTiming(animation: TownAnimationParams, params: CompletionRenderParams) {
  const { delay, spread } = townCompletionTiming(animation);
  const start = Math.max(0, delay - params.city.leadMs);
  const duration = Math.min(params.pulseMs, ANIMATION_TIMING.regionMs - start);
  return { start, spread, duration, last: ANIMATION_TIMING.regionMs - duration };
}

export function monasteryPulseTiming(params: CompletionRenderParams['monastery'], budget: number = ANIMATION_TIMING.regionMs) {
  const { waveDelayMs, tileDurationMs } = params;
  const scale = Math.min(1, budget / (waveDelayMs * Math.SQRT2 + tileDurationMs));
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
  return Math.max(0, 1 - Math.abs(2 * elapsed / duration - 1));
}
