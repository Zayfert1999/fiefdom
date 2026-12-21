/** Общий диалог настроек интерфейса для главного меню, лобби и партии. */
import { Keyboard } from 'lucide-react';
import { useState } from 'react';
import { setDynamicShadows, useGraphicsSettings } from '@/state/graphicsSettings';
import { AudioSettingsControls } from './AudioSettingsControls';
import { Button } from './Button';
import { Modal } from './Modal';
import styles from './designSystem.module.css';

export function SettingsDialog({ onClose, onOpenHotkeys }: { onClose: () => void; onOpenHotkeys: () => void }) {
  const [reduced, setReduced] = useState(() => document.documentElement.hasAttribute('data-reduce-ui'));
  const dynamicShadows = useGraphicsSettings(state => state.dynamicShadows);

  return (
    <Modal title="Настройки" onClose={onClose}>
      <AudioSettingsControls />
      <div className={styles.settingsSection} role="group" aria-label="Графика">
        <h3>Графика</h3>
        <label className={styles.settingsToggle}>
          <input type="checkbox" checked={dynamicShadows} onChange={event => setDynamicShadows(event.target.checked)} />
          Динамические тени
        </label>
      </div>
      <label className={styles.settingsToggle}>
        <input type="checkbox" checked={reduced} onChange={event => {
          document.documentElement.toggleAttribute('data-reduce-ui', event.target.checked);
          setReduced(event.target.checked);
        }} />
        Уменьшить движение интерфейса
      </label>
      <Button onClick={onOpenHotkeys} className={styles.settingsKeys}>
        <Keyboard size={20} aria-hidden="true" /> Управление
      </Button>
    </Modal>
  );
}
