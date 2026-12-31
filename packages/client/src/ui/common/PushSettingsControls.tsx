/** Настройки системных уведомлений и запрос разрешения по действию игрока. */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { gamePushKinds } from '@fiefdom/shared/protocol/events';
import { setPushEnabled, supportsPush, usePushAvailability, usePushSettings } from '@/pwa/pushSettings';
import styles from './designSystem.module.css';

export function PushSettingsControls() {
  const { t } = useTranslation();
  const { enabled, events } = usePushSettings();
  const { key, ready } = usePushAvailability();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const supported = supportsPush();
  const allowed = supported && Notification.permission !== 'denied';

  async function toggle(next: boolean) {
    setBusy(true);
    setFailed(false);
    try {
      setFailed(!await setPushEnabled(next));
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
        <input type="checkbox" checked={enabled && allowed} disabled={busy || (!enabled && (!allowed || !key || !ready))}
          onChange={event => { void toggle(event.currentTarget.checked); }} />
        {t('push.enable')}
      </label>
      <small>{t(!supported ? 'push.unsupported' : !allowed ? 'push.denied' :
        !key || !ready ? 'push.unavailable' : 'push.description')}</small>
      {failed && <p role="status">{t('push.failed')}</p>}
      {enabled && gamePushKinds.map(kind => (
        <label key={kind} className={styles.settingsToggle}>
          <input type="checkbox" checked={events.includes(kind)} disabled={!enabled || !allowed || busy}
            onChange={event => usePushSettings.setState({
              events: event.currentTarget.checked ? [...events, kind] : events.filter(item => item !== kind),
            })} />
          {t('push.' + kind)}
        </label>
      ))}
    </div>
  );
}
