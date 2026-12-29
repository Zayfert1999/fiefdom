/** Общие параметры локальной и сетевой сессии. */
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, Grid2x2X, Layers2 } from 'lucide-react';
import styles from '@/ui/lobby/lobby.module.css';

interface SessionSettingsProps {
  showDeadCells: boolean;
  enabledDeckView: boolean;
  disabled?: boolean;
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
  const sectionId = useId();
  const [openOption, setOpenOption] = useState<string | null>(null);
  const options = [
    { key: 'showDeadCells', Icon: Grid2x2X, checked: showDeadCells, onChange: onToggleDeadCells },
    { key: 'viewDeck', Icon: Layers2, checked: enabledDeckView, onChange: onToggleDeckView },
  ] as const;
  return (
    <fieldset className={styles.settingsGroup}>
      <legend>{t('lobby.sessionSettings')}</legend>
      {options.map(({ key, Icon, checked, onChange }) => {
        const label = t(`lobby.${key}`);
        const descriptionId = `${sectionId}-${key}`;
        const open = openOption === key;
        return (
          <div key={key}>
            <div className={styles.expansionRow}>
              <button type="button" className={styles.expansionTitle} aria-expanded={open} aria-controls={descriptionId}
                onClick={() => setOpenOption(open ? null : key)}>
                <Icon className={styles.expansionIcon} aria-hidden="true" />
                <span>{label}</span>
                <ChevronDown className={styles.expansionChevron} size={16} aria-hidden="true" />
              </button>
              <label className={styles.expansionToggle}>
                <input type="checkbox" className={styles.settingCheckbox} aria-label={label}
                  aria-describedby={open ? descriptionId : undefined} checked={checked} disabled={disabled} onChange={onChange} />
              </label>
            </div>
            <p id={descriptionId} className={styles.expansionDescription} hidden={!open}>{t(`lobby.${key}Description`)}</p>
          </div>
        );
      })}
    </fieldset>
  );
};
