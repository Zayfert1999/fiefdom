// packages/client/src/ui/hotkeys/HotkeysModal.tsx
// ⌨️ Модальное окно с подсказками по горячим клавишам.
// Переиспользует общий стиль модальных окон из game.module.css.

import { useEffect } from 'react';
import {
  HOTKEYS_BY_CATEGORY,
  CATEGORY_LABELS,
  CATEGORY_ORDER,
  formatHotkeyKey,
  type HotkeyCategory,
  type HotkeyDefinition,
} from './hotkeys';
import modalStyles from '@/ui/common/modal.module.css';
import styles from './HotkeysModal.module.css';

interface HotkeysModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const HotkeysModal = ({ isOpen, onClose }: HotkeysModalProps) => {
  // ============================================
  // ⌨️ Закрытие по Escape
  // ============================================
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  // ============================================
  // 📋 Рендер одной категории хоткеев
  // ============================================
  const renderCategory = (category: HotkeyCategory, hotkeys: readonly HotkeyDefinition[]) => (
    <div key={category} className={styles.hotkeysSection}>
      <h3 className={styles.hotkeysSectionTitle}>
        {CATEGORY_LABELS[category]}
      </h3>
      <div className={styles.hotkeysList}>
        {hotkeys.map((def) => (
          <div key={`${category}-${def.key}`} className={styles.hotkeyRow}>
            <span className={styles.hotkeyDescription}>{def.description}</span>
            <kbd className={styles.hotkeyKey}>
              {formatHotkeyKey(def)}
            </kbd>
          </div>
        ))}
      </div>
    </div>
  );

  return (
    // ============================================
    // 🌑 Оверлей (клик закрывает модалку)
    // ============================================
    <div className={modalStyles.modalOverlay} onClick={onClose}>
      {/* ============================================
          📦 Карточка модального окна
          ============================================ */}
      <div
        className={modalStyles.modalCard}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Заголовок */}
        <div className={modalStyles.modalHeader}>
          {/* Spacer слева (для симметричного центрирования) */}
          <div style={{ width: '36px' }} />

          <h2 className={modalStyles.modalTitle}>⌨️ Горячие клавиши</h2>

          {/* Кнопка закрытия */}
          <button
            className={modalStyles.modalCloseBtn}
            onClick={onClose}
            aria-label="Закрыть"
          >
            ✕
          </button>
        </div>

        {/* Список категорий */}
        <div className={styles.hotkeysContent}>
          {CATEGORY_ORDER.map(cat =>
            renderCategory(
              cat,
              HOTKEYS_BY_CATEGORY[cat].filter((def) => import.meta.env.DEV || !def.devOnly)
            )
          )}

          {/* Подсказка внизу */}
          <div className={styles.hotkeysHint}>
            💡 <strong>Совет:</strong>{' '}
            <kbd>Esc</kbd> — закрыть
          </div>
        </div>
      </div>
    </div>
  );
};