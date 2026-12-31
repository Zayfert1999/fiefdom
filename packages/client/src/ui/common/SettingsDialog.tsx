/** Общий диалог настроек интерфейса для главного меню, лобби и партии. */
import { useTranslation } from 'react-i18next';
import { ChevronDown, Keyboard } from 'lucide-react';
import { useId, useState } from 'react';
import { isAOAvailable, updateDeviceSettings, useDeviceSettings } from '@/state/graphicsSettings';
import { isLanguage, languages } from '@/i18n/languages';
import { AudioSettingsControls } from './AudioSettingsControls';
import { PushSettingsControls } from './PushSettingsControls';
import { Button } from './Button';
import { Modal } from './Modal';
import styles from './designSystem.module.css';

export function SettingsDialog({ onClose, onOpenHotkeys }: { onClose: () => void; onOpenHotkeys: () => void }) {
  const { t } = useTranslation();
  const languageId = useId();
  const [reduced, setReduced] = useState(() => document.documentElement.hasAttribute('data-reduce-ui'));
  const dynamicShadows = useDeviceSettings(state => state.dynamicShadows);
  const ambientOcclusion = useDeviceSettings(state => state.ambientOcclusion);
  const language = useDeviceSettings(state => state.language);

  return (
    <Modal title={t("settings.title")} onClose={onClose}>
      <div className={styles.languageRow}>
        <h3 className={styles.languageLabel}><label htmlFor={languageId}>{t('settings.language')}</label></h3>
        <span className={styles.languageControl}>
          <select id={languageId} className={styles.languageSelect} value={language} onChange={event => {
            const value = event.currentTarget.value;
            if (value === 'auto' || isLanguage(value)) updateDeviceSettings({ language: value });
          }}>
            <option value="auto">{t('settings.systemLanguage')}</option>
            {Object.entries(languages).map(([code, name]) =>
              <option key={code} value={code} lang={code}>{name}</option>
            )}
          </select>
          <ChevronDown size={16} aria-hidden="true" />
        </span>
      </div>
      <AudioSettingsControls />
      <PushSettingsControls />
      <div className={styles.settingsSection} role="group" aria-label={t("settings.graphics")}>
        <h3>{t("settings.graphics")}</h3>
        <label className={styles.settingsToggle}>
          <input type="checkbox" checked={dynamicShadows} onChange={event => updateDeviceSettings({ dynamicShadows: event.target.checked })} />
          {t("settings.shadows")}
        </label>
        {isAOAvailable() && <label className={styles.settingsToggle}>
          <input type="checkbox" checked={ambientOcclusion} onChange={event => updateDeviceSettings({ ambientOcclusion: event.target.checked })} />
          {t("settings.ambientOcclusion")}
        </label>}
      </div>
      <label className={styles.settingsToggle}>
        <input type="checkbox" checked={reduced} onChange={event => {
          document.documentElement.toggleAttribute('data-reduce-ui', event.target.checked);
          setReduced(event.target.checked);
        }} />
        {t("settings.reduceMotion")}
      </label>
      <Button onClick={onOpenHotkeys} className={styles.settingsKeys}>
        <Keyboard size={20} aria-hidden="true" /> {t("settings.controls")}
      </Button>
    </Modal>
  );
}
