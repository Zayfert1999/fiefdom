/** Настройки устройства для микшера и интерфейса. Хранятся отдельно от партии. */
import { create } from 'zustand';
import { AUDIO_CONFIG, parseAudioSettings, type AudioChannel, type AudioSettings } from './audioConfig';

const STORAGE_KEY = 'fiefdom.audio.v1';

function loadSettings(): AudioSettings {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved !== null) return parseAudioSettings(JSON.parse(saved));
  } catch {
    // Повреждённые записи и закрытое хранилище одинаково допускают запуск с настройками по умолчанию.
  }
  return { ...AUDIO_CONFIG.settings };
}

export const useAudioSettings = create<{ settings: AudioSettings }>(() => ({ settings: loadSettings() }));

function saveSettings(settings: AudioSettings): void {
  useAudioSettings.setState({ settings });
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Настройка продолжает действовать до закрытия страницы.
  }
}

export function setAudioVolume(channel: AudioChannel, value: number): void {
  if (!Number.isFinite(value)) return;
  saveSettings({ ...useAudioSettings.getState().settings, [channel]: Math.max(0, Math.min(1, value)) });
}

export function setAudioMuted(muted: boolean): void {
  saveSettings({ ...useAudioSettings.getState().settings, muted });
}
