// ⌨️ Модальное окно с подсказками по горячим клавишам.

import { useTranslation } from 'react-i18next';
import { Camera, Gamepad2, Lightbulb, Settings } from 'lucide-react';
import {
  HOTKEYS_BY_CATEGORY,
  CATEGORY_LABELS,
  CATEGORY_ORDER,
  formatHotkeyKey,
  type HotkeyCategory,
  type HotkeyDefinition,
} from './hotkeys';
import { Modal } from '../common/Modal';
import styles from './HotkeysModal.module.css';

const categoryIcons = { game: Gamepad2, camera: Camera, system: Settings };

interface HotkeysModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const HotkeysModal = ({ isOpen, onClose }: HotkeysModalProps) => {
  const { t } = useTranslation();

  if (!isOpen) return null;

  // 📋 Рендер одной категории хоткеев
  const renderCategory = (category: HotkeyCategory, hotkeys: readonly HotkeyDefinition[]) => {
    const Icon = categoryIcons[category];
    return (
      <div key={category} className={styles.hotkeysSection}>
        <h3 className={styles.hotkeysSectionTitle}>
          <Icon size={18} aria-hidden="true" /> {t(CATEGORY_LABELS[category])}
        </h3>
        <div className={styles.hotkeysList}>
          {hotkeys.map((def) => (
            <div key={`${category}-${def.key}`} className={styles.hotkeyRow}>
              <span className={styles.hotkeyDescription}>{def.devOnly ? def.description : t(def.description)}</span>
              <kbd className={styles.hotkeyKey}>
                {def.key === ' ' ? t('hotkeys.space') : formatHotkeyKey(def)}
              </kbd>
            </div>
          ))}
        </div>
      </div>
    );
  };

  return (
    <Modal title={t("settings.controls")} onClose={onClose} allowDialogHotkeys>
        <div className={styles.hotkeysContent}>
          {CATEGORY_ORDER.map(cat =>
            renderCategory(
              cat,
              HOTKEYS_BY_CATEGORY[cat].filter((def) => import.meta.env.DEV || !def.devOnly)
            )
          )}

          {/* Подсказка внизу */}
          <div className={styles.hotkeysHint}>
            <Lightbulb size={16} aria-hidden="true" /> <strong>{t("hotkeys.hint")}</strong>{' '}
            <kbd>Esc</kbd> {t("hotkeys.close")}
          </div>
        </div>
    </Modal>
  );
};