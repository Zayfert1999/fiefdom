/** Хранит запросы на пересчёт солнечной карты до завершения теневого прохода. */
import { createContext, useContext, useLayoutEffect } from 'react';

type ShadowReason = 'geometry' | 'animation' | 'animation end' | 'coverage' | 'light' | 'context' | 'manual' | 'continuous';
export type ShadowDiagnostics = ReturnType<typeof createShadowInvalidation>;

export function createShadowInvalidation(wake: () => void = () => {}) {
  let pending: ShadowReason | undefined;
  let urgent = false;
  let lastPassAt = -Infinity;
  let lastReason: ShadowReason | undefined;
  let lastRequest: ShadowReason | undefined;
  let updates = 0;
  let requests = 0;
  let size = 0;
  const recent: number[] = [];

  function prune(now: number) {
    while (recent.length && recent[0] <= now - 1000) recent.shift();
  }

  return {
    connect(invalidateFrame: () => void) {
      const previous = wake;
      wake = invalidateFrame;
      if (pending) wake();
      return () => { if (wake === invalidateFrame) wake = previous; };
    },
    invalidate(reason: ShadowReason, immediate = true) {
      requests++;
      lastRequest = reason;
      if (!urgent || immediate) pending = reason;
      urgent ||= immediate;
      wake();
    },
    next(now: number, interval: number) {
      return urgent || now - lastPassAt >= interval ? pending : undefined;
    },
    didRender(reason: ShadowReason, now: number, mapSize: number) {
      pending = undefined;
      urgent = false;
      lastPassAt = now;
      lastReason = reason;
      size = mapSize;
      updates++;
      recent.push(now);
      prune(now);
    },
    read(now = performance.now()) {
      prune(now);
      return { updates, requests, updatesPerSecond: recent.length, lastReason, lastRequest, size };
    },
  };
}

export const ShadowInvalidationContext = createContext<ShadowDiagnostics | null>(null);

export function useShadowInvalidation() {
  return useContext(ShadowInvalidationContext)?.invalidate;
}

/** Учитывает добавление, замену и удаление кастера после применения изменений React. */
export function useShadowCaster(...dependencies: unknown[]) {
  const invalidate = useShadowInvalidation();
  // Список зависимостей задаёт владелец геометрии, его длина фиксирована в точке вызова.
  /* eslint-disable react-hooks/exhaustive-deps */
  useLayoutEffect(() => {
    invalidate?.('geometry');
    return () => invalidate?.('geometry');
  }, [invalidate, ...dependencies]);
  /* eslint-enable react-hooks/exhaustive-deps */
}
