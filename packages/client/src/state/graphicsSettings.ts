/** Локальная настройка графики для меню и доски, независимая от сохранения партии. */
import { create } from 'zustand';

const STORAGE_KEY = 'fiefdom.graphics.v1';

function loadDynamicShadows(): boolean {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')?.dynamicShadows !== false;
  } catch {
    // Если хранилище недоступно, игра запускается с обычным освещением и тенями.
    return true;
  }
}

export const useGraphicsSettings = create<{ dynamicShadows: boolean }>(() => ({
  dynamicShadows: loadDynamicShadows(),
}));

export function setDynamicShadows(dynamicShadows: boolean): void {
  useGraphicsSettings.setState({ dynamicShadows });
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ dynamicShadows }));
  } catch {
    // Настройка продолжает действовать до закрытия страницы.
  }
}
