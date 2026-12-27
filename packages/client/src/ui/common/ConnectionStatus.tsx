/** Индикатор сети с видимой или доступной экранному диктору подписью. Вызывающий экран передаёт состояние подключения. */
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import styles from './designSystem.module.css';

const labels = {
  online: "connection.online",
  offline: "connection.offline",
  reconnecting: "connection.reconnecting",
};

export type ConnectionState = keyof typeof labels;

export function ConnectionStatus({ state, compact = false }: { state: ConnectionState; compact?: boolean }) {
  const { t } = useTranslation();
  const label = t(labels[state]);
  return (
    <span role="status" title={compact ? label : undefined} className={clsx(styles.status, styles[state])}>
      {compact ? <span className={styles.visuallyHidden}>{label}</span> : label}
    </span>
  );
}
