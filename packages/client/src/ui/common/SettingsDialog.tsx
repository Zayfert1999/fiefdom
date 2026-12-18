/** Общий диалог настроек интерфейса для главного меню, лобби и партии. */
import { Keyboard } from 'lucide-react';
import { useState } from 'react';
import { AudioSettingsControls } from './AudioSettingsControls';
import { Button } from './Button';
import { Modal } from './Modal';
import styles from './designSystem.module.css';

export function SettingsDialog({ onClose, onOpenHotkeys }: { onClose: () => void; onOpenHotkeys: () => void }) {
  const [reduced, setReduced] = useState(() => document.documentElement.hasAttribute('data-reduce-ui'));

  return (
    <Modal title="Настройки" onClose={onClose}>
      <AudioSettingsControls />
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
