/** Блокирует управление на любом экране до завершения восстановления сессии. */
import { useTranslation } from 'react-i18next';
import { useLayoutEffect, useRef } from 'react';
import { useGameStore } from '@/state/useGameStore';
import styles from '../lobby/lobby.module.css';
import layout from './designSystem.module.css';

export function ReconnectingOverlay() {
  const { t } = useTranslation();
  const restoring = useGameStore(s => s.isReconnectingToRoom);
  const reconnecting = useGameStore(s => s.isReconnecting && s.roomId !== null);
  const roomId = useGameStore(s => s.roomId);
  const error = useGameStore(s => s.connectionError);
  const dialog = useRef<HTMLDialogElement>(null);
  const visible = restoring || reconnecting;

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!visible || !element) return;
    // Нативный верхний слой сохраняет открытый ранее диалог и его фокус.
    // При нескольких окнах браузер может отправить неотменяемый cancel.
    // Состоянием восстановления распоряжается только клиент.
    element.setAttribute('closedby', 'none');
    element.showModal();
    return () => element.close();
  }, [visible]);

  if (!visible) return null;
  return (
    <dialog ref={dialog} data-recovery aria-labelledby="recovery-title"
      className={`fief-ui ${layout.modal} ${styles.recovery}`}
      onCancel={event => event.preventDefault()} onKeyDown={event => {
        if (event.key === 'Escape') event.preventDefault();
        event.stopPropagation();
      }}>
      <div role="status" className={layout.modalLayout}>
        <div className={styles.reconnectSpinner} />
        <h2 id="recovery-title" className={styles.reconnectTitle}>
          {restoring ? t("connection.restoringGame") : t("connection.restoring")}
        </h2>
        <div className={layout.modalBody}>
          <p className={styles.reconnectSubtitle}>{roomId ? t('lobby.roomWithCode', { code: roomId }) : t(error ?? 'connection.connecting')}</p>
        </div>
      </div>
    </dialog>
  );
}
