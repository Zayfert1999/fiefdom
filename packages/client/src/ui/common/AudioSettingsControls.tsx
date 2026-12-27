/** Секция звука в общем диалоге настроек меню, лобби и партии. */
import { useTranslation } from 'react-i18next';
import { VolumeX, Volume2, Music, Trees, MousePointerClick } from 'lucide-react';
import { Button } from './Button';
import { useEffect, useRef } from 'react';
import { audioManager } from '@/audio/audioManager';
import type { AudioChannel } from '@/audio/audioConfig';
import { setAudioMuted, setAudioVolume, useAudioSettings } from '@/audio/audioSettings';
import styles from './AudioSettingsControls.module.css';

const channels: Record<AudioChannel, string> = {
  master: "sound.master",
  music: "sound.music",
  ambient: "sound.ambient",
  sfx: "sound.sfx",
};

export function AudioSettingsControls() {
  const { t, i18n } = useTranslation();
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
    <div className={styles.controls} role="group" aria-label={t("sound.title")}>
      <div className={styles.header}>
        <h3>{t("sound.title")}</h3>
        <Button role="switch" aria-label={t("sound.muteToggle")} aria-checked={!settings.muted}
          onClick={() => setAudioMuted(!settings.muted)}>
          {settings.muted ? <VolumeX size={18} aria-hidden="true" /> : <Volume2 size={18} aria-hidden="true" />}
          {settings.muted ? t("sound.enable") : t("sound.disable")}
        </Button>
      </div>
      {(Object.keys(channels) as AudioChannel[]).map(channel => {
        const Icon = { master: Volume2, music: Music, ambient: Trees, sfx: MousePointerClick }[channel];
        const level = Math.round(settings[channel] * 100);
        const percent = new Intl.NumberFormat(i18n.resolvedLanguage, { style: 'percent' }).format(level / 100);
        const isEffect = channel === 'sfx';
        return (
          <label key={channel} className={styles.channel}>
            <Icon size={20} aria-hidden="true" />
            <span>{t(channels[channel])}</span>
            <span className={styles.percent} aria-hidden="true">{percent}</span>
            <input ref={isEffect ? effectSlider : undefined} type="range" min={0} max={100}
              value={level} aria-valuetext={percent} onChange={event => {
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
