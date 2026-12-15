/** Секция звука в общем диалоге настроек меню, лобби и партии. */
import { useEffect, useRef } from 'react';
import { audioManager } from '@/audio/audioManager';
import type { AudioChannel } from '@/audio/audioConfig';
import { setAudioMuted, setAudioVolume, useAudioSettings } from '@/audio/audioSettings';
import styles from './AudioSettingsControls.module.css';

const channels: Record<AudioChannel, string> = {
  master: 'Общая громкость',
  sfx: 'Звуковые эффекты',
  music: 'Музыка',
  ambient: 'Звуки окружения',
};

export function AudioSettingsControls() {
  const settings = useAudioSettings(state => state.settings);
  const effectSlider = useRef<HTMLInputElement>(null);
  const keyboardInteraction = useRef(false);
  const changed = useRef(false);

  function previewEffect() {
    if (!changed.current) return;
    changed.current = false;
    audioManager.playSfx('tile_place');
  }

  useEffect(() => {
    // У range нативный change приходит при завершении перетаскивания,
    // а React onChange обновляет громкость на каждом шаге.
    const slider = effectSlider.current;
    const commit = () => queueMicrotask(() => { if (!keyboardInteraction.current) previewEffect(); });
    slider?.addEventListener('change', commit);
    return () => slider?.removeEventListener('change', commit);
  }, []);

  return (
    <div className={styles.controls} role="group" aria-label="Звук">
      <h3>Звук</h3>
      <label className={styles.toggle}>
        <input type="checkbox" role="switch" checked={!settings.muted}
          onChange={event => setAudioMuted(!event.target.checked)} />
        Включить звук
      </label>
      {(Object.keys(channels) as AudioChannel[]).map(channel => {
        const level = Math.round(settings[channel] * 100);
        const isEffect = channel === 'sfx';
        return (
          <label key={channel} className={styles.channel}>
            <span>{channels[channel]}</span>
            <span className={styles.percent} aria-hidden="true">{level}%</span>
            <input ref={isEffect ? effectSlider : undefined} type="range" min={0} max={100}
              value={level} aria-valuetext={level + '%'} onChange={event => {
                if (isEffect) changed.current = true;
                setAudioVolume(channel, event.currentTarget.valueAsNumber / 100);
              }}
              onKeyDown={isEffect ? () => { keyboardInteraction.current = true; } : undefined}
              onKeyUp={isEffect ? () => { keyboardInteraction.current = false; previewEffect(); } : undefined}
              onBlur={isEffect ? () => { keyboardInteraction.current = false; previewEffect(); } : undefined} />
          </label>
        );
      })}
    </div>
  );
}
