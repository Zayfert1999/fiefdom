/** Глобальные настройки устройства для интерфейса и доски, независимые от партии. */
import { RENDER_PARAMS } from '@/renderer3d/config/renderParams';
import { create } from 'zustand';
import { isLanguage, type LanguagePreference } from '@/i18n/languages';

// Используем прежнюю запись, чтобы сохранить настройку теней у существующих игроков.
const STORAGE_KEY = 'fiefdom.graphics.v1';

export const isAOAvailable = () => RENDER_PARAMS.ambientOcclusion.enabled;

interface DeviceSettings {
  dynamicShadows: boolean;
  ambientOcclusion: boolean;
  language: LanguagePreference;
}

function loadSettings(): DeviceSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    return {
      dynamicShadows: saved?.dynamicShadows !== false,
      ambientOcclusion: saved?.ambientOcclusion === true,
      language: isLanguage(saved?.language) ? saved.language : 'auto',
    };
  } catch {
    return { dynamicShadows: true, ambientOcclusion: false, language: 'auto' };
  }
}

export const useDeviceSettings = create<DeviceSettings>(loadSettings);

export function updateDeviceSettings(patch: Partial<DeviceSettings>): void {
  useDeviceSettings.setState(patch);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(useDeviceSettings.getState()));
  } catch {
    // Настройки продолжают действовать до закрытия страницы.
  }
}
