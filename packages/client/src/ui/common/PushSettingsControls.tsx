/** Настройки системных уведомлений и запрос разрешения по действию игрока. */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { gamePushKinds } from '@fiefdom/shared/protocol/events';
import { setPushEnabled, usePushAvailability, usePushSettings } from '@/pwa/pushSettings';
import { Button } from './Button';
import styles from './designSystem.module.css';

export function PushSettingsControls() {
  const { t } = useTranslation();
  const { enabled, events } = usePushSettings();
  const { key, ready, permission } = usePushAvailability();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const supported = permission !== null;
  const allowed = supported && permission !== 'denied';
  const canEnable = allowed && Boolean(key) && ready;

  async function toggle(next: boolean) {
    setBusy(true);
    setFailed(false);
    try {
      await setPushEnabled(next);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.settingsSection} role="group" aria-label={t('push.heading')}>
      <h3>{t('push.heading')}</h3>
      <label className={styles.settingsToggle}>
        <input type="checkbox" checked={enabled && allowed} disabled={busy || !allowed || (!enabled && !canEnable)}
          onChange={event => { void toggle(event.currentTarget.checked); }} />
        {t('push.enable')}
      </label>
      <small>{t(!supported ? 'push.unsupported' : !allowed ? 'push.denied' :
        !key || !ready ? 'push.unavailable' : 'push.description')}</small>
      {enabled && canEnable && (permission === 'default' || failed) && (
        <Button pending={busy} onClick={() => { void toggle(true); }}>{t('push.allow')}</Button>
      )}
      {failed && <p role="status">{t('push.failed')}</p>}
      {enabled && allowed && gamePushKinds.map(kind => (
        <label key={kind} className={styles.settingsToggle}>
          <input type="checkbox" checked={events.includes(kind)} disabled={busy}
            onChange={event => usePushSettings.setState({
              events: event.currentTarget.checked ? [...events, kind] : events.filter(item => item !== kind),
            })} />
          {t('push.' + kind)}
        </label>
      ))}
    </div>
  );
}
