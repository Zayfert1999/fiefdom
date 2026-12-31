/** Наблюдает видимость страницы, не демонтируя сцену при сворачивании. */
import { useSyncExternalStore } from 'react';

function subscribe(listener: () => void) {
  document.addEventListener('visibilitychange', listener);
  return () => document.removeEventListener('visibilitychange', listener);
}

export function usePageHidden() {
  return useSyncExternalStore(subscribe, () => document.hidden);
}
