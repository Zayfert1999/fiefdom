/** Индикатор сети с видимой или доступной экранному диктору подписью. Вызывающий экран передаёт состояние подключения. */
import clsx from 'clsx';
import styles from './designSystem.module.css';

const labels = {
  online: 'Подключено',
  offline: 'Нет подключения',
  reconnecting: 'Восстанавливаем соединение…',
};

export type ConnectionState = keyof typeof labels;

export function ConnectionStatus({ state, compact = false }: { state: ConnectionState; compact?: boolean }) {
  return (
    <span role="status" title={compact ? labels[state] : undefined} className={clsx(styles.status, styles[state])}>
      {compact ? <span className={styles.visuallyHidden}>{labels[state]}</span> : labels[state]}
    </span>
  );
}
