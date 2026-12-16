/** Проверки жизненного цикла микшера с управляемыми событиями Howler и временем. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readdirSync } from 'node:fs';
import { audioManager } from './audioManager';
import { AUDIO_CONFIG } from './audioConfig';
import { useAudioSettings } from './audioSettings';

const { instances } = vi.hoisted(() => {
  class MockHowl {
    status = 'loading';
    listeners = new Map<string, Array<{ callback: (id: number, error?: string) => void; once: boolean }>>();
    play = vi.fn(() => 1);
    stop = vi.fn();
    pause = vi.fn();
    volume = vi.fn();
    unload = vi.fn(() => { this.status = 'unloaded'; });
    state() { return this.status; }
    load() { return this; }
    constructor(readonly options: { src: string[] }) { instances.push(this); }
    on(name: string, callback: (id: number) => void) {
      this.listeners.set(name, [...this.listeners.get(name) ?? [], { callback, once: false }]);
    }
    once(name: string, callback: (id: number, error?: string) => void) {
      this.listeners.set(name, [...this.listeners.get(name) ?? [], { callback, once: true }]);
    }
    emit(name: string) {
      if (name === 'load') this.status = 'loaded';
      const callbacks = this.listeners.get(name) ?? [];
      this.listeners.set(name, callbacks.filter(listener => !listener.once));
      callbacks.forEach(listener => listener.callback(1));
    }
  }
  const instances: MockHowl[] = [];
  vi.doMock('howler', () => ({ Howl: MockHowl, Howler: { volume: vi.fn(), mute: vi.fn() } }));
  return { instances };
});

const find = (file: string) => [...instances].reverse().find(track => track.options.src[0].endsWith('/' + file))!;
let page: EventTarget & { hidden: boolean };
let browser: EventTarget;

function gesture() {
  const event = new Event('keydown');
  Object.defineProperty(event, 'isTrusted', { value: true });
  page.dispatchEvent(event);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['performance', 'setInterval', 'clearInterval'] });
  instances.length = 0;
  page = Object.assign(new EventTarget(), { hidden: false });
  browser = new EventTarget();
  vi.stubGlobal('document', page);
  vi.stubGlobal('window', browser);
  useAudioSettings.setState({ settings: { ...AUDIO_CONFIG.settings } });
  audioManager.init();
  audioManager.setScene('menu');
});

afterEach(() => {
  audioManager.dispose();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('микшер', () => {
  it('ждёт жеста, не дублирует init и освобождает ресурсы перед новым init', () => {
    const count = instances.length;
    audioManager.init();
    page.dispatchEvent(new Event('keydown'));
    expect(instances).toHaveLength(count);
    gesture();
    const menu = find('hearth.mp3');
    expect(menu.play).not.toHaveBeenCalled();
    menu.emit('load');
    expect(menu.play).toHaveBeenCalledTimes(1);
    audioManager.dispose();
    expect(instances.every(howl => howl.unload.mock.calls.length === 1)).toBe(true);
    const disposedCount = instances.length;
    gesture();
    expect(instances).toHaveLength(disposedCount);
    audioManager.init();
    expect(instances.length).toBeGreaterThan(disposedCount);
  });

  it('повторяет единственный доступный вариант с cooldown и пропускает неудачную загрузку', () => {
    gesture();
    const first = find('tile_place_1.wav');
    const second = find('tile_place_2.wav');
    find('tile_place_3.wav').emit('loaderror');
    audioManager.playSfx('tile_place');
    first.emit('load');
    expect(first.play).not.toHaveBeenCalled();
    audioManager.playSfx('tile_place');
    audioManager.playSfx('tile_place');
    expect(first.play).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(AUDIO_CONFIG.sfx.tile_place.cooldownMs);
    audioManager.playSfx('tile_place');
    expect(first.play).toHaveBeenCalledTimes(2);
    second.emit('load');
    vi.advanceTimersByTime(AUDIO_CONFIG.sfx.tile_place.cooldownMs);
    audioManager.playSfx('tile_place');
    expect(second.play).toHaveBeenCalledTimes(1);
    second.emit('playerror');
    expect(second.stop).toHaveBeenCalledWith(1);
  });

  it('отменяет загрузку устаревшей сцены и начинает fade при старте дорожки', () => {
    gesture();
    const old = find('hearth.mp3');
    const orchard = find('orchard.mp3');
    orchard.emit('load');
    orchard.emit('play');
    audioManager.setScene('game');
    old.emit('load');
    expect(old.unload).toHaveBeenCalled();
    expect(old.play).not.toHaveBeenCalled();
    expect(orchard.play).toHaveBeenCalledTimes(1);
    const meadows = find('meadows.mp3');
    vi.advanceTimersByTime(5000);
    meadows.emit('load');
    vi.advanceTimersByTime(5000);
    expect(meadows.volume).toHaveBeenLastCalledWith(0);
    meadows.emit('play');
    vi.advanceTimersByTime(1250);
    expect(meadows.volume).toHaveBeenLastCalledWith(0.17);
    useAudioSettings.setState({ settings: { ...AUDIO_CONFIG.settings, music: 0.6 } });
    expect(meadows.volume).toHaveBeenLastCalledWith(0.3);
    audioManager.setScene('gameOver');
    audioManager.setScene('game');
    vi.advanceTimersByTime(2500);
    expect(meadows.stop).not.toHaveBeenCalled();
    expect(meadows.volume).toHaveBeenLastCalledWith(0.6);
  });

  it('различает ограниченную повторную загрузку и восстановление после autoplay', () => {
    gesture();
    const initial = find('hearth.mp3');
    initial.emit('loaderror');
    browser.dispatchEvent(new Event('online'));
    const retry = find('hearth.mp3');
    expect(retry).not.toBe(initial);
    retry.emit('loaderror');
    browser.dispatchEvent(new Event('online'));
    expect(find('hearth.mp3')).toBe(retry);
    const orchard = find('orchard.mp3');
    orchard.emit('load');
    orchard.emit('playerror');
    gesture();
    expect(orchard.play).toHaveBeenCalledTimes(2);
  });

  it('приостанавливает фон и после скрытой смены сцены возобновляет только актуальные дорожки', () => {
    gesture();
    const menu = find('hearth.mp3');
    const orchard = find('orchard.mp3');
    for (const track of [menu, orchard]) {
      track.emit('load');
      track.emit('play');
    }
    page.hidden = true;
    page.dispatchEvent(new Event('visibilitychange'));
    expect(menu.pause).toHaveBeenCalledWith(1);
    expect(orchard.pause).toHaveBeenCalledWith(1);
    audioManager.setScene('gameOver');
    page.hidden = false;
    page.dispatchEvent(new Event('visibilitychange'));
    expect(menu.stop).toHaveBeenCalledWith(1);
    expect(menu.play).toHaveBeenCalledTimes(1);
    expect(orchard.play).toHaveBeenCalledTimes(2);
  });
});

it('каталог соответствует аудиофайлам в public', () => {
  const files = [
    ...Object.values(AUDIO_CONFIG.music).map(track => track.file),
    ...Object.values(AUDIO_CONFIG.ambient).map(track => track.file),
    ...Object.values(AUDIO_CONFIG.sfx).flatMap(effect => effect.files),
  ];
  expect(files.sort()).toEqual(readdirSync(new URL('../../public/audio/', import.meta.url)).sort());
});
