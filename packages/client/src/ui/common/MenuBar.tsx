/** Навигация меню и лобби. Настройки оформления не зависят от состояния партии. */
import { ArrowLeft, Settings, Keyboard } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Button } from './Button';
import { Modal } from './Modal';
import { HotkeysModal } from '../hotkeys/HotkeysModal';
import styles from './designSystem.module.css';

export function MenuBar({ children, onBack }: { children?: ReactNode; onBack?: () => void }) {
  const [dialog, setDialog] = useState<'settings' | 'keys' | null>(null);
  const [reduced, setReduced] = useState(() => document.documentElement.hasAttribute('data-reduce-ui'));

  return (
    <div className={styles.menuBar}>
      {onBack && <Button aria-label="Назад" title="Назад" onClick={onBack}><ArrowLeft size={20} /></Button>}
      {children}
      <Button aria-label="Настройки" onClick={() => setDialog('settings')}>
        <Settings size={20} aria-hidden="true" />
      </Button>
      {dialog === 'settings' && (
        <Modal title="Настройки" onClose={() => setDialog(null)}>
          <label>
            <input type="checkbox" checked={reduced} onChange={event => {
              document.documentElement.toggleAttribute('data-reduce-ui', event.target.checked);
              setReduced(event.target.checked);
            }} />
            Уменьшить движение интерфейса
          </label>
          <Button onClick={() => setDialog('keys')} className={styles.keys}><Keyboard size={20} /> Управление</Button>
        </Modal>
      )}
      <HotkeysModal isOpen={dialog === 'keys'} onClose={() => setDialog(null)} />
    </div>
  );
}
