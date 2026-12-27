/** Выбор состава партии из зарегистрированных дополнений и его показ в комнате. */
import { contentRegistry } from '@fiefdom/shared/content/registry';
import type { GameConfig } from '@fiefdom/shared/game/gameConfig';
import styles from './lobby.module.css';

const expansions = contentRegistry.getExpansions().filter(expansion => expansion.id !== 'base');

export function ExpansionSettings({ value, onChange }: { value: GameConfig; onChange?: (config: GameConfig) => void }) {
  return (
    <fieldset className={styles.expansionSettings} disabled={!onChange}>
      <legend>Дополнения</legend>
      {expansions.map(({ id, name }) => (
        <label key={id} className={styles.settingRow}>
          <input type="checkbox" className={styles.settingCheckbox} checked={value.expansions.includes(id)}
            onChange={event => onChange?.({ expansions: event.target.checked
              ? [...value.expansions, id] : value.expansions.filter(expansion => expansion !== id) })} />
          <span className={styles.settingLabel}>{name}</span>
        </label>
      ))}
    </fieldset>
  );
}
