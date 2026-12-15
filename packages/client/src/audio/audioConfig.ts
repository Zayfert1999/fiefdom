/** Строгая загрузка каталога ресурсов и параметров клиентского звука. */
import { configRange, validateConfigShape } from '@/configValidation';
import config from './audioConfig.json';

const volume = 0;
const loopShape = { file: '', volume };
const single = { files: [''], volume, cooldownMs: 0 };
const variants = { ...single, files: ['', '', ''] };
const shape = {
  settings: { master: volume, sfx: volume, music: volume, ambient: volume, muted: false },
  transitions: { musicFadeMs: 0, ambientFadeMs: 0, gameOverFadeMs: 0 },
  music: { menu: loopShape, game: loopShape },
  ambient: { nature: loopShape },
  sfx: {
    ui_click: variants, tile_rotate: variants, tile_place: variants, meeple_place: variants,
    invalid: single, tile_pickup: single, meeple_return: single, turn_start: single,
    score: single, road_complete: single, city_complete: single, monastery_complete: single,
    victory: single,
  },
};

validateConfigShape(config, shape, 'audioConfig');

export type AudioSettings = typeof shape.settings;
export type AudioChannel = Exclude<keyof AudioSettings, 'muted'>;
export type SfxId = keyof typeof shape.sfx;

export function validateAudioSettings(settings: AudioSettings): void {
  for (const channel of ['master', 'sfx', 'music', 'ambient'] satisfies AudioChannel[]) {
    configRange(settings[channel], 0, 1, 'audio.settings.' + channel);
  }
}

function validateFile(file: string, extension: 'mp3' | 'wav'): void {
  if (!/^[\w-]+\.(mp3|wav)$/.test(file) || !file.endsWith('.' + extension)) {
    throw new Error('audioConfig: неверное имя аудиофайла ' + file);
  }
}

validateAudioSettings(config.settings);
for (const [key, duration] of Object.entries(config.transitions)) {
  configRange(duration, 1, Infinity, 'audio.transitions.' + key);
}
for (const track of [...Object.values(config.music), ...Object.values(config.ambient)]) {
  configRange(track.volume, 0, 1, track.file + '.volume');
  validateFile(track.file, 'mp3');
}
for (const [id, effect] of Object.entries(config.sfx)) {
  configRange(effect.volume, 0, 1, 'audio.sfx.' + id + '.volume');
  configRange(effect.cooldownMs, 0, Infinity, 'audio.sfx.' + id + '.cooldownMs');
  if (new Set(effect.files).size !== effect.files.length) throw new Error('audioConfig: повтор файла в ' + id);
  effect.files.forEach(file => validateFile(file, 'wav'));
}

export const AUDIO_CONFIG = config;

export function parseAudioSettings(value: unknown): AudioSettings {
  validateConfigShape(value, shape.settings, 'audio.settings');
  // Общая проверка формы уже проверила все обязательные ключи и их типы.
  const settings = value as AudioSettings;
  validateAudioSettings(settings);
  return settings;
}
