/** Выбор состава партии из зарегистрированных дополнений и его показ в комнате. */
import { useTranslation } from 'react-i18next';
import { useId, useState } from 'react';
import { ChevronDown, Wheat } from 'lucide-react';
import { contentRegistry } from '@fiefdom/shared/content/registry';
import type { GameConfig } from '@fiefdom/shared/game/gameConfig';
import Abbot from '@/assets/svg/meeples/abbot.svg?react';
import styles from './lobby.module.css';

const expansions = contentRegistry.getExpansions().filter(expansion => expansion.id !== 'base');

export function ExpansionSettings({ value, onChange }: { value: GameConfig; onChange?: (config: GameConfig) => void }) {
  const { t } = useTranslation();
  const sectionId = useId();
  const [openExpansion, setOpenExpansion] = useState<string | null>(null);

  return (
    <fieldset className={styles.expansionSettings}>
      <legend>{t("lobby.expansions")}</legend>
      {expansions.map(({ id, name: contentName, description }) => {
        const name = t('expansions.' + id + '.name', { defaultValue: contentName });
        const Icon = id === 'abbots' ? Abbot : Wheat;
        const enabled = value.expansions.includes(id);
        const open = openExpansion === id;
        const descriptionId = `${sectionId}-${id}`;
        return (
          <div key={id}>
            <div className={styles.expansionRow}>
              <button type="button" className={styles.expansionTitle} aria-expanded={open}
                aria-controls={descriptionId} onClick={() => setOpenExpansion(open ? null : id)}>
                <Icon className={styles.expansionIcon} aria-hidden="true" />
                <span>{name}</span>
                <ChevronDown className={styles.expansionChevron} size={16} aria-hidden="true" />
              </button>
              <label className={styles.expansionToggle}>
                <input type="checkbox" className={styles.settingCheckbox} aria-label={name}
                  checked={enabled} disabled={!onChange}
                  onChange={event => onChange?.({ ...value, expansions: event.target.checked
                    ? [...value.expansions, id] : value.expansions.filter(expansion => expansion !== id) })} />
              </label>
            </div>
            <p id={descriptionId} className={styles.expansionDescription} hidden={!open}>{t('expansions.' + id + '.description', { defaultValue: description })}</p>
            {id === 'farmers' && enabled && (
              <div className={styles.expansionOption}>
                <label className={styles.expansionRow}>
                  <span>{t('expansions.farmers.highlights')}</span>
                  <span className={styles.expansionToggle}>
                    <input type="checkbox" className={styles.settingCheckbox} checked={value.showRegions ?? true}
                      disabled={!onChange} aria-describedby={`${descriptionId}-highlights`}
                      onChange={event => onChange?.({ ...value, showRegions: event.target.checked })} />
                  </span>
                </label>
                <p id={`${descriptionId}-highlights`}>{t('expansions.farmers.highlightsDescription')}</p>
              </div>
            )}
          </div>
        );
      })}
    </fieldset>
  );
}
