/** Подписка React на проверенные шаблоны, загруженные песочницей. */
import { useSyncExternalStore } from 'react';
import { getTiles, subscribe } from '@/devtools/sandbox/state/tileDataLoader';
import type { TileDefinition } from '@fiefdom/shared/game/types';

export function useLiveTiles(): readonly TileDefinition[] {
    return useSyncExternalStore(subscribe, getTiles, getTiles);
}
