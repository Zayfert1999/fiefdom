/** Показывает установку, ручные инструкции и статус обновления в главном меню. */
import { useTranslation } from 'react-i18next';
import { useState, useSyncExternalStore } from 'react';
import { Download, RefreshCw, Info } from 'lucide-react';
import { Modal } from '../ui/common/Modal';
import { Button } from '../ui/common/Button';
import { subscribe, getStatus, install } from './runtime';
import styles from './install.module.css';

const guides = {
  'iPhone / iPad': [
    "pwa.iosShare",
    "pwa.iosHome",
    "pwa.iosAdd",
  ],
  Android: [
    "pwa.androidMenu",
    "pwa.androidAdd",
  ],
  desktop: [
    "pwa.desktopBrowser",
    "pwa.desktopInstall",
  ],
};
type Device = keyof typeof guides;
function device(): Device {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
    ? 'iPhone / iPad'
    : /Android/.test(navigator.userAgent)
      ? 'Android'
      : 'desktop';
}
export function InstallApp() {
  const { t } = useTranslation();
  const status = useSyncExternalStore(subscribe, getStatus);
  const [dialog, open] = useState<'install' | 'update' | 'failure' | null>(null);
  const [platform, select] = useState(device);
  const [message, setMessage] = useState('');
  function close() {
    open(null);
    setMessage('');
  }
  async function request() {
    const outcome = await install();
    setMessage(
      outcome === 'dismissed'
        ? "pwa.dismissed"
        : outcome === 'error'
          ? "pwa.promptFailed"
          : '',
    );
  }
  const failureTitle = status.offlineReady ? t("pwa.updateFailed") : t("pwa.offlineUnavailable");
  const title =
    dialog === 'update'
      ? t("pwa.update")
      : dialog === 'failure'
        ? failureTitle
        : status.installed
          ? t("pwa.installed")
          : status.accepted
            ? t("pwa.accepted")
            : t("pwa.title");
  if (!dialog && status.installed && !status.update && !status.failed) return null;
  return (
    <div className={styles.install}>
      {!status.installed && (
        <Button onClick={() => open('install')}>
          <Download size={18} /> {t("pwa.title")}
        </Button>
      )}
      {status.update ? (
        <Button onClick={() => open('update')}>
          <RefreshCw size={18} aria-hidden="true" /> {t("pwa.update")}
        </Button>
      ) : (
        status.failed && (
          <Button onClick={() => open('failure')}>
            <Info size={18} /> {failureTitle}
          </Button>
        )
      )}
      {dialog && (
        <Modal
          title={title}
          onClose={close}
          actions={
            dialog === 'install' && !status.installed && status.ready && !status.busy ? (
              <Button variant="primary" onClick={request}>
                {t("pwa.install")}
              </Button>
            ) : (
              <Button onClick={close}>{t("common.gotIt")}</Button>
            )
          }
        >
          {dialog === 'update' ? (
            <p>{t("pwa.applyUpdate")}</p>
          ) : dialog === 'failure' ? (
            <p>
              {status.offlineReady ? t('pwa.currentVersion') + ' ' : ''}
              {t("pwa.checkStorage")}
            </p>
          ) : status.installed ? (
            <p>{t("pwa.openIcon")}</p>
          ) : (
            <div className={styles.guide}>
              <p>
                {t("pwa.intro")}
              </p>
              <div role="status">{status.busy ? t("pwa.confirm") : (message ? t(message) : '') ||
                (status.accepted ? t("pwa.wait") :
                  status.offlineReady ? t("pwa.offlineReady") : '')}</div>
              {!status.ready && !status.busy && (
                <>
                  <div className={styles.tabs}>
                    {(Object.keys(guides) as Device[]).map((d) => (
                      <Button key={d} aria-pressed={platform === d} onClick={() => select(d)}>
                        {d === 'desktop' ? t('pwa.desktop') : d}
                      </Button>
                    ))}
                  </div>
                  <ol>
                    {guides[platform].map((line) => (
                      <li key={line}>{t(line)}</li>
                    ))}
                  </ol>
                  <p>
                    {t("pwa.noInstallOption")}
                  </p>
                </>
              )}
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}
