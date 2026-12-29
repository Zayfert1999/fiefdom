/** Общие параметры локальной и сетевой сессии. */
// Используется в LocalLobby и NetworkLobby.

import { useTranslation } from 'react-i18next';
import styles from '@/ui/lobby/lobby.module.css';

interface SessionSettingsProps {
  // 🌟 Текущие значения
  showDeadCells: boolean;
  enabledDeckView: boolean;
  // 🌟 Отключение (например, для не-хостов в сетевом лобби)
  disabled?: boolean;
  // 🌟 Колбэки изменения
  onToggleDeadCells: () => void;
  onToggleDeckView: () => void;
}

export const SessionSettings = ({
  showDeadCells,
  enabledDeckView,
  disabled = false,
  onToggleDeadCells,
  onToggleDeckView,
}: SessionSettingsProps) => {
  const { t } = useTranslation();
  return (
    <details className={styles.settingsPanel}>
      <summary>{t("lobby.sessionSettings")}</summary>

      {/* Показывать мёртвые клетки */}
      <label className={styles.settingRow}>
        <input
          type="checkbox"
          checked={showDeadCells}
          onChange={onToggleDeadCells}
          disabled={disabled}
          className={styles.settingCheckbox}
        />
        <span className={styles.settingLabel}>{t("lobby.showDeadCells")}</span>
      </label>

      {/* Просмотр колоды */}
      <label className={styles.settingRow}>
        <input
          type="checkbox"
          checked={enabledDeckView}
          onChange={onToggleDeckView}
          disabled={disabled}
          className={styles.settingCheckbox}
        />
        <span className={styles.settingLabel}>{t("lobby.viewDeck")}</span>
      </label>
    </details>
  );
};
