/** Общая очередь уведомлений. Нативные диалоги располагаются выше любого z-index. */
import { useTranslation } from 'react-i18next';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useToastStore, type Toast, type ToastType } from '@/state/useToastStore';
import styles from '@/ui/common/toast.module.css';

/** Должна совпадать с длительностью toastOut в toast.module.css */
const EXIT_DURATION_MS = 200;

const ICONS: Record<ToastType, string> = {
  info: 'M12 11v6M12 7v.5',
  success: 'M7 12l3 3 7-7',
  warning: 'M12 7v6M12 17v.5',
  error: 'M8 8l8 8M16 8l-8 8',
};

const TYPE_CLASS: Record<ToastType, string> = {
  info: styles.info,
  success: styles.success,
  warning: styles.warning,
  error: styles.error,
};

interface ToastItemProps {
  toast: Toast;
  onDismiss: (id: number) => void;
}

const ToastItem = ({ toast, onDismiss }: ToastItemProps) => {
  const { t } = useTranslation();
  const [leaving, setLeaving] = useState(false);

  // После начала анимации выхода убираем toast из store
  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => onDismiss(toast.id), EXIT_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [leaving, onDismiss, toast.id]);

  return (
    <div
      className={`${styles.toast} ${TYPE_CLASS[toast.type]} ${leaving ? styles.leaving : ''}`}
      role={toast.type === 'error' ? 'alert' : 'status'}
      onClick={() => setLeaving(true)}
      title={t("toast.dismissHint")}
    >
      <svg className={styles.icon} width="20" height="20" viewBox="0 0 24 24" fill="none"
        stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <circle cx="12" cy="12" r="10" />
        <path d={ICONS[toast.type]} />
      </svg>
      <span className={styles.message}>{t(toast.message, { ...toast.values, defaultValue: toast.message })}</span>
      <button
        type="button"
        className={styles.close}
        aria-label={t("toast.dismiss")}
        onClick={(e) => {
          e.stopPropagation();
          setLeaving(true);
        }}
      >
        <X size={18} aria-hidden="true" />
      </button>

      {/* Полоска прогресса = таймер жизни. duration 0 → toast не закрывается сам */}
      {toast.duration > 0 && (
        <div
          className={styles.progress}
          style={{ animationDuration: `${toast.duration}ms` }}
          onAnimationEnd={() => setLeaving(true)}
        />
      )}
    </div>
  );
};

// Следим за открытием диалогов и сменой экрана только пока есть сообщения.
// Портал переносит одну очередь в ближайшую доступную область.
function watchDialogs(update: () => void) {
  const observer = new MutationObserver(update);
  observer.observe(document.body, { subtree: true, childList: true, attributeFilter: ['open'] });
  return () => observer.disconnect();
}

const toastHost = () => document.querySelector('dialog[data-recovery][open]')
  ?? document.querySelector('dialog:modal') ?? document.querySelector('[data-notices]') ?? document.body;

export const ToastContainer = () => {
  const hasMessages = useToastStore(s => s.toasts.length > 0);
  return hasMessages ? <ActiveToasts /> : null;
};

function ActiveToasts() {
  const { t } = useTranslation();
  const host = useSyncExternalStore(watchDialogs, toastHost);
  const toasts = useToastStore((s) => s.toasts);
  const dismiss = useToastStore((s) => s.dismiss);

  return createPortal(
    <div className={styles.container} role="region" aria-label={t("toast.title")}>
      {toasts.map((t) => (
        <ToastItem key={t.id} toast={t} onDismiss={dismiss} />
      ))}
    </div>, host
  );
}
