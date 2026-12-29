// Управляемая настройка времени на партию для лобби.
// Используется и в LocalLobby, и в NetworkLobby — как и SessionSettings.
// Controlled-компонент: значение и колбэк приходят через пропсы.
//
// Онлайн-игра: таймер обязателен (`allowDisable` не передаётся — переключателя нет).
// Локальная игра: `allowDisable` показывает переключатель «Таймер», выключенный
// таймер = value === null.

import { Trans, useTranslation } from 'react-i18next';
import { Clock } from 'lucide-react';
import { useState } from 'react';
import {
  TIME_CONTROL_LIMITS,
  DEFAULT_TIME_CONTROL,
  normalizeTimeControl,
  type TimeControl,
} from '@fiefdom/shared/game/fischerClock';
import { formatTimeControl } from './formatTimeControl';
import styles from '@/ui/lobby/timeControl.module.css';
import lobbyStyles from '@/ui/lobby/lobby.module.css';

interface TimeControlSettingsProps {
  /** Текущее значение; null — таймер выключен (допустимо только при allowDisable) */
  value: TimeControl | null;
  onChange: (value: TimeControl | null) => void;
  /** Показать переключатель «Таймер вкл/выкл» (локальная игра) */
  allowDisable?: boolean;
  /** Заблокировать (например, для не-хостов в сетевом лобби) */
  disabled?: boolean;
}

/** Готовые пресеты: быстрый выбор вместо двух слайдеров */
const PRESETS: ReadonlyArray<{ label: string; key: string; value: TimeControl }> = [
  { label: '3+5', key: 'time.fast', value: { baseSeconds: 180, incrementSeconds: 5 } },
  { label: '5+5', key: 'time.standard', value: DEFAULT_TIME_CONTROL },
  { label: '10+5', key: 'time.relaxed', value: { baseSeconds: 600, incrementSeconds: 5 } },
];

const isSame = (a: TimeControl, b: TimeControl): boolean =>
  a.baseSeconds === b.baseSeconds && a.incrementSeconds === b.incrementSeconds;

export const TimeControlSettings = ({
  value,
  onChange,
  allowDisable = false,
  disabled = false,
}: TimeControlSettingsProps) => {
  const { t } = useTranslation();
  const [custom, setCustom] = useState(false);
  const enabled = value !== null;
  const current = value ?? DEFAULT_TIME_CONTROL;
  const showCustom = custom || !PRESETS.some(preset => isSame(preset.value, current));
  const { baseSeconds: base, incrementSeconds: inc } = TIME_CONTROL_LIMITS;

  const update = (patch: Partial<TimeControl>) =>
    onChange(normalizeTimeControl({ ...current, ...patch }));

  return (
    <div className={`${lobbyStyles.settingsPanel} ${styles.panel}`}>
      <h3 className={lobbyStyles.sectionTitle}><Clock size={20} aria-hidden="true" /> {t("time.fischer")}</h3>

      {/* Переключатель — только там, где таймер можно отключить */}
      {allowDisable && (
        <label className={`${lobbyStyles.settingRow} ${styles.toggle}`}>
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => onChange(e.target.checked ? current : null)}
            disabled={disabled}
            className={lobbyStyles.settingCheckbox}
          />
          <span className={lobbyStyles.settingLabel}>{t("time.limit")}</span>
        </label>
      )}

      {enabled && (
        <>
          <div className={styles.summary} aria-live="polite">
            {formatTimeControl(current, t)}
          </div>

          <div className={styles.presets}>
            {PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                aria-pressed={!showCustom && isSame(preset.value, current)}
                className={`${styles.preset} ${!showCustom && isSame(preset.value, current) ? styles.presetActive : ''}`}
                disabled={disabled}
                onClick={() => { setCustom(false); onChange(preset.value); }}
              >
                <span>{t(preset.key)}</span>
                <small>{preset.label}</small>
              </button>
            ))}
            <button type="button" disabled={disabled} aria-pressed={showCustom}
              className={`${styles.preset} ${showCustom ? styles.presetActive : ''}`}
              onClick={() => setCustom(true)}>{t("time.custom")}</button>
          </div>
          {showCustom && (
            <div>
              {/* Основное время */}
              <label className={styles.sliderRow}>
                <span className={styles.sliderLabel}>
                  <Trans t={t} i18nKey="time.baseValue" values={{ minutes: Math.round(current.baseSeconds / 60) }} />
                </span>
                <input
                  type="range"
                  className={styles.slider}
                  min={base.min}
                  max={base.max}
                  step={base.step}
                  value={current.baseSeconds}
                  disabled={disabled}
                  onChange={(e) => update({ baseSeconds: Number(e.target.value) })}
                />
              </label>

              {/* Инкремент */}
              <label className={styles.sliderRow}>
                <span className={styles.sliderLabel}>
                  <Trans t={t} i18nKey="time.incrementValue" values={{ seconds: current.incrementSeconds }} />
                </span>
                <input
                  type="range"
                  className={styles.slider}
                  min={inc.min}
                  max={inc.max}
                  step={inc.step}
                  value={current.incrementSeconds}
                  disabled={disabled}
                  onChange={(e) => update({ incrementSeconds: Number(e.target.value) })}
                />
              </label>
            </div>
          )}
        </>
      )}
    </div>
  );
};
