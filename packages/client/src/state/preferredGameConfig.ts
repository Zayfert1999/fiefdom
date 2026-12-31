/** Локальный выбор дополнений для новых партий и комнат. */
import { create } from 'zustand';
import { contentRegistry } from '@fiefdom/shared/content/registry';
import type { GameConfig } from '@fiefdom/shared/game/gameConfig';

const STORAGE_KEY = 'fiefdom.expansions.v1';

function loadPreferredGameConfig(): GameConfig {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    const config = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : null;
    const expansions = Array.isArray(stored) ? stored
      : config && 'expansions' in config && Array.isArray(config.expansions) ? config.expansions : [];
    if (stored !== null) {
      return {
        expansions: contentRegistry.getExpansions()
          .filter(({ id }) => id !== 'base' && expansions.includes(id))
          .map(({ id }) => id),
        showRegions: config && 'showRegions' in config && typeof config.showRegions === 'boolean'
          ? config.showRegions : true,
      };
    }
  } catch {
    // Если хранилище недоступно или запись повреждена, используем базовый набор.
  }
  return { expansions: [], showRegions: true };
}

export const usePreferredGameConfig = create<GameConfig>(loadPreferredGameConfig);

export function setPreferredGameConfig(config: GameConfig): void {
  usePreferredGameConfig.setState(config, true);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Выбор доступен в текущей вкладке, даже если его нельзя записать.
  }
}
