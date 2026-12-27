/** Локальный выбор дополнений для новых партий и комнат. */
import { create } from 'zustand';
import { contentRegistry } from '@fiefdom/shared/content/registry';
import type { GameConfig } from '@fiefdom/shared/game/gameConfig';

const STORAGE_KEY = 'fiefdom.expansions.v1';

function loadPreferredGameConfig(): GameConfig {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    if (Array.isArray(stored)) {
      return {
        expansions: contentRegistry.getExpansions()
          .filter(({ id }) => id !== 'base' && stored.includes(id))
          .map(({ id }) => id),
      };
    }
  } catch {
    // Если хранилище недоступно или запись повреждена, используем базовый набор.
  }
  return { expansions: [] };
}

export const usePreferredGameConfig = create<GameConfig>(loadPreferredGameConfig);

export function setPreferredGameConfig(config: GameConfig): void {
  usePreferredGameConfig.setState(config, true);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config.expansions));
  } catch {
    // Выбор доступен в текущей вкладке, даже если его нельзя записать.
  }
}
