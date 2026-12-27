// 🌟 Переиспользуемый компонент настроек сессии.
// Используется в LocalLobby и NetworkLobby.

import { useTranslation } from 'react-i18next';
import styles from '@/ui/lobby/lobby.module.css';

interface SessionSettingsProps {
  // 🌟 Текущие значения
  showRegions: boolean;
  showDeadCells: boolean;
  enabledDeckView: boolean;
  // 🌟 Отключение (например, для не-хостов в сетевом лобби)
  disabled?: boolean;
  // 🌟 Колбэки изменения
  onToggleRegions: () => void;
  onToggleDeadCells: () => void;
  onToggleDeckView: () => void;
}

export const SessionSettings = ({
  showRegions,
  showDeadCells,
  enabledDeckView,
  disabled = false,
  onToggleRegions,
  onToggleDeadCells,
  onToggleDeckView,
}: SessionSettingsProps) => {
  const { t } = useTranslation();
  return (
    <details className={styles.settingsPanel}>
      <summary>{t("lobby.sessionSettings")}</summary>

      {/* Показывать регионы */}
      <label className={styles.settingRow}>
        <input
          type="checkbox"
          checked={showRegions}
          onChange={onToggleRegions}
          disabled={disabled}
          className={styles.settingCheckbox}
        />
        <span className={styles.settingLabel}>{t("lobby.showRegions")}</span>
      </label>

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