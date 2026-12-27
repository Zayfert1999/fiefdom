/** Модальное окно дизайн-системы. Монтируется на время показа поверх текущего экрана. */
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { Button } from './Button';
import styles from './designSystem.module.css';

export function Modal({
  title, onClose, children, actions, className, allowDialogHotkeys, confirm,
}: { title: string; onClose: () => void; children: ReactNode; actions?: ReactNode; className?: string; allowDialogHotkeys?: boolean; confirm?: boolean }) {
  const { t } = useTranslation();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();

  useLayoutEffect(() => {
    const dialog = dialogRef.current!;
    const previousFocus = dialog.ownerDocument.activeElement;
    // showModal переносит окно в верхний слой и исключает остальную страницу из Tab-навигации.
    // Лениво загруженная колода могла смонтироваться уже после потери связи.
    const recovery = document.querySelector('dialog[data-recovery][open]');
    const open = () => {
      if (!dialog.isConnected || dialog.open) return;
      dialog.showModal();
      closeRef.current?.focus();
    };
    if (recovery) recovery.addEventListener('close', open, { once: true });
    else open();
    return () => {
      recovery?.removeEventListener('close', open);
      dialog.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className={[styles.modal, className].filter(Boolean).join(" ")}
      aria-labelledby={titleId}
      onClick={event => {
        if (event.target !== event.currentTarget) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right ||
            event.clientY < bounds.top || event.clientY > bounds.bottom) onClose();
      }}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onKeyDown={allowDialogHotkeys ? undefined : event => event.stopPropagation()}
    >
      <div className={styles.modalLayout}>
        <div className={styles.modalHeader}>
          <h2 id={titleId}>{title}</h2>
          <Button ref={closeRef} variant="quiet" aria-label={t("common.close")} onClick={onClose}><X size={20} aria-hidden="true" /></Button>
        </div>
        <div className={styles.modalBody} tabIndex={0}>{children}</div>
        {actions && <footer className={styles.actions}>{confirm && <Button onClick={onClose}>{t("common.cancel")}</Button>}{actions}</footer>}
      </div>
    </dialog>
  );
}
