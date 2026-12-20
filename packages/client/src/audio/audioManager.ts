/** Микшер Howler: загрузка эффектов и фоновых дорожек, переходы и восстановление звука. */
import { logger } from '@/utils/logger';
import { Howl, Howler } from 'howler';
import { AUDIO_CONFIG, type SfxId } from './audioConfig';
import { useAudioSettings } from './audioSettings';

export type AudioScene = 'menu' | 'game' | 'gameOver' | 'silent';

const loops = {
  menu: { ...AUDIO_CONFIG.music.menu, channel: 'music' },
  game: { ...AUDIO_CONFIG.music.game, channel: 'music' },
  nature: { ...AUDIO_CONFIG.ambient.nature, channel: 'ambient' },
} as const;
type LoopId = keyof typeof loops;

interface Fade {
  from: number;
  to: number;
  start: number;
  duration: number;
}

interface PlayingLoop {
  howl: Howl;
  id?: number;
  level: number;
  fade?: Fade;
  paused: boolean;
  failed: boolean;
  loadFailed: boolean;
  playing: boolean;
}

interface Effect {
  variants: Howl[];
  previous: Howl | null;
  lastPlayedAt: number;
}

const audioUrl = (file: string) => import.meta.env.BASE_URL + 'audio/' + file;
const gestureEvents = ['click', 'keydown', 'touchend'] as const;
const FADE_STEP_MS = 25;

class AudioManager {
  private scene: AudioScene = 'menu';
  private active = false;
  private effects = new Map<SfxId, Effect>();
  private tracks = new Map<LoopId, PlayingLoop>();
  private retriedLoads = new Set<LoopId>();
  private unsubscribe?: () => void;
  private fadeTimer?: ReturnType<typeof setInterval>;

  init(): void {
    if (this.unsubscribe) return;
    // Первый Web Audio-эффект регистрирует обработчик разблокировки Howler.
    // Дорожки HTML5 создаются в syncLoops после жеста, когда этот обработчик уже наполнил пул.
    this.loadEffect('ui_click');
    this.unsubscribe = useAudioSettings.subscribe(this.applySettings);
    this.applySettings();
    this.watchGesture(true);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    window.addEventListener('online', this.retryLoads);
    document.addEventListener('click', this.onClick, { capture: true });
  }

  setScene(scene: AudioScene): void {
    if (scene === this.scene) return;
    this.scene = scene;
    if (scene === 'silent') this.stopEffects();
    this.syncLoops(true);
  }

  playSfx(id: SfxId): void {
    const settings = useAudioSettings.getState().settings;
    if (!this.active || document.hidden || this.scene === 'silent' || settings.muted || !settings.sfx || !settings.master) return;

    const effect = this.loadEffect(id);
    const now = performance.now();
    if (now - effect.lastPlayedAt < AUDIO_CONFIG.sfx[id].cooldownMs) return;
    const loaded = effect.variants.filter(howl => howl.state() === 'loaded');
    if (!loaded.length) return;
    const choices = loaded.length > 1 ? loaded.filter(howl => howl !== effect.previous) : loaded;

    const variant = choices[Math.floor(Math.random() * choices.length)];
    effect.previous = variant;
    effect.lastPlayedAt = now;
    variant.play();
  }

  dispose(): void {
    if (!this.unsubscribe) return;
    this.unsubscribe();
    this.unsubscribe = undefined;
    this.active = false;
    this.scene = 'menu';
    this.watchGesture(false);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    window.removeEventListener('online', this.retryLoads);
    document.removeEventListener('click', this.onClick, { capture: true });
    this.stopFadeTimer();
    for (const effect of this.effects.values()) effect.variants.forEach(howl => howl.unload());
    for (const track of this.tracks.values()) track.howl.unload();
    this.effects.clear();
    this.tracks.clear();
    this.retriedLoads.clear();
  }

  private loadEffect(id: SfxId): Effect {
    const existing = this.effects.get(id);
    if (existing) return existing;
    const settings = useAudioSettings.getState().settings;
    const { files, volume } = AUDIO_CONFIG.sfx[id];
    const effect = {
      variants: files.map(file => {
        const howl = new Howl({ src: [audioUrl(file)], volume: settings.sfx * volume, preload: false });
        // Если браузер отклонил короткий акцент, его момент уже прошёл.
        howl.on('playerror', soundId => howl.stop(soundId));
        howl.once('loaderror', (_id, error) => {
          if (import.meta.env.DEV) logger.debug('audio', 'audio-manager-debug', 'Не загружен эффект', { error });
          howl.unload();
        });
        howl.load();
        return howl;
      }),
      previous: null,
      lastPlayedAt: -Infinity,
    };
    this.effects.set(id, effect);
    return effect;
  }

  private loadLoop(key: LoopId): PlayingLoop {
    const existing = this.tracks.get(key);
    if (existing) return existing;
    const howl = new Howl({ src: [audioUrl(loops[key].file)], html5: true, loop: true, pool: 1, volume: 0, preload: false });
    const track: PlayingLoop = { howl, level: 0, paused: false, failed: false, loadFailed: false, playing: false };
    howl.once('load', () => {
      if (this.tracks.get(key) !== track || !this.wantsLoop(key)) return;
      this.retriedLoads.delete(key);
      this.syncLoops();
    });
    howl.once('loaderror', (_id, error) => {
      if (this.tracks.get(key) !== track) return;
      if (import.meta.env.DEV) logger.debug('audio', 'audio-manager-debug-2', 'Не загружена фоновая дорожка', { error });
      track.loadFailed = true;
      this.stopLoop(track);
      howl.unload();
    });
    howl.on('play', soundId => {
      if (track.id !== soundId || this.tracks.get(key) !== track) return;
      if (!this.wantsLoop(key) || document.hidden || track.paused) return;
      track.playing = true;
      this.syncLoops();
      if (![...this.tracks].some(([id, loop]) => this.wantsLoop(id) && loop.failed)) this.watchGesture(false);
    });
    howl.on('playerror', soundId => {
      if (track.id !== soundId || this.tracks.get(key) !== track) return;
      track.id = undefined;
      track.paused = false;
      track.failed = true;
      track.playing = false;
      track.level = 0;
      track.fade = undefined;
      howl.stop(soundId);
      if (this.wantsLoop(key)) this.watchGesture(true);
    });
    howl.once('unlock', () => {
      if (!track.failed || this.tracks.get(key) !== track || !this.wantsLoop(key)) return;
      track.failed = false;
      this.syncLoops();
    });
    this.tracks.set(key, track);
    howl.load();
    return track;
  }

  private readonly onClick = (event: MouseEvent): void => {
    if (!(event.target instanceof Element)) return;
    if (event.target.closest('button:not(:disabled):not([aria-disabled="true"]):not([data-game-action])')) {
      this.playSfx('ui_click');
    }
  };

  private watchGesture(watch: boolean): void {
    for (const type of gestureEvents) {
      if (watch) document.addEventListener(type, this.onGesture, { capture: true });
      else document.removeEventListener(type, this.onGesture, { capture: true });
    }
  }

  private readonly onGesture = (event: Event): void => {
    if (!this.unsubscribe || !event.isTrusted || document.hidden) return;
    this.watchGesture(false);
    this.active = true;
    for (const track of this.tracks.values()) track.failed = false;
    this.syncLoops(true);
    for (const key of Object.keys(AUDIO_CONFIG.sfx) as SfxId[]) this.loadEffect(key);
  };

  private readonly applySettings = (): void => {
    const settings = useAudioSettings.getState().settings;
    Howler.volume(settings.master);
    Howler.mute(settings.muted);
    if (settings.muted || !settings.sfx || !settings.master) this.stopEffects();
    for (const [id, effect] of this.effects) {
      for (const howl of effect.variants) howl.volume(settings.sfx * AUDIO_CONFIG.sfx[id].volume);
    }
    this.tracks.forEach((track, key) => this.updateLoopVolume(key, track));
  };

  private stopEffects(): void {
    for (const effect of this.effects.values()) effect.variants.forEach(howl => {
      if (howl.state() === 'loaded') howl.stop();
    });
  }

  private wantsLoop(key: LoopId): boolean {
    return key === 'nature' ? this.scene !== 'silent' : this.scene === key;
  }

  private readonly retryLoads = (): void => this.syncLoops(true);

  private readonly onVisibilityChange = (): void => {
    if (!document.hidden) {
      this.syncLoops();
      return;
    }
    this.stopEffects();
    this.stopFadeTimer();
    for (const [key, track] of this.tracks) {
      track.fade = undefined;
      if (track.id === undefined) continue;
      if (this.wantsLoop(key)) {
        track.howl.pause(track.id);
        track.paused = true;
        track.playing = false;
      } else {
        this.stopLoop(track);
      }
    }
  };

  private syncLoops(retry = false): void {
    if (!this.active || document.hidden) return;
    const now = performance.now();
    const { musicFadeMs, ambientFadeMs, gameOverFadeMs } = AUDIO_CONFIG.transitions;
    for (const key of Object.keys(loops) as LoopId[]) {
      const desired = this.wantsLoop(key);
      let track = this.tracks.get(key);
      if (!desired && track && track.howl.state() !== 'loaded') {
        this.tracks.delete(key);
        track.howl.unload();
        this.retriedLoads.delete(key);
        continue;
      }
      if (desired && track?.loadFailed && retry && !this.retriedLoads.has(key)) {
        this.retriedLoads.add(key);
        this.tracks.delete(key);
        track = undefined;
      }
      if (desired && !track) track = this.loadLoop(key);
      if (!track) continue;

      // Howler ставит play() незагруженного файла в очередь. Ждём load,
      // чтобы смена сцены могла отменить запуск, а fade отсчитываем от play.
      if (desired && !track.failed && !track.loadFailed && track.howl.state() === 'loaded' &&
          (track.id === undefined || track.paused)) {
        this.updateLoopVolume(key, track);
        track.id = track.howl.play(track.id);
        track.paused = false;
      } else if (!desired && track.paused) {
        // Сцена могла смениться в скрытой вкладке. Ушедший трек не нужно выводить из паузы.
        this.stopLoop(track);
      }
      if (track.id === undefined) continue;
      if (desired && !track.playing) continue;

      const target = desired ? 1 : 0;
      if (track.fade?.to === target) continue;
      if (track.level === target) {
        if (!desired) this.stopLoop(track);
        else track.fade = undefined;
        continue;
      }

      const duration = key === 'nature' ? ambientFadeMs : this.scene === 'gameOver' ? gameOverFadeMs : musicFadeMs;
      track.fade = { from: track.level, to: target, start: now, duration };
    }
    if (this.fadeTimer === undefined && [...this.tracks.values()].some(track => track.fade)) {
      this.fadeTimer = setInterval(this.updateFades, FADE_STEP_MS);
    }
  }

  private readonly updateFades = (): void => {
    const now = performance.now();
    let fading = false;
    for (const [key, track] of this.tracks) {
      const fade = track.fade;
      if (!fade) continue;
      const progress = Math.min(1, (now - fade.start) / fade.duration);
      track.level = fade.from + (fade.to - fade.from) * progress;
      this.updateLoopVolume(key, track);
      if (progress === 1) {
        track.fade = undefined;
        if (fade.to === 0) this.stopLoop(track);
      } else {
        fading = true;
      }
    }
    if (!fading) this.stopFadeTimer();
  };

  private updateLoopVolume(key: LoopId, track: PlayingLoop): void {
    const settings = useAudioSettings.getState().settings;
    const { channel, volume } = loops[key];
    // Уровень перехода независим от уровня канала. Слайдер меняет амплитуду, сохраняя ход перехода.
    if (track.howl.state() === 'loaded') track.howl.volume(settings[channel] * volume * track.level);
  }

  private stopLoop(track: PlayingLoop): void {
    if (track.id !== undefined) track.howl.stop(track.id);
    track.id = undefined;
    track.paused = false;
    track.playing = false;
    track.level = 0;
    track.fade = undefined;
  }

  private stopFadeTimer(): void {
    clearInterval(this.fadeTimer);
    this.fadeTimer = undefined;
  }
}

export const audioManager = new AudioManager();
