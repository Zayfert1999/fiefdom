/** Навигация меню и лобби с доступом к общему диалогу настроек. */
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Settings } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Button } from './Button';
import { SettingsDialog } from './SettingsDialog';
import { HotkeysModal } from '../hotkeys/HotkeysModal';
import styles from './designSystem.module.css';

export function MenuBar({ children, onBack }: { children?: ReactNode; onBack?: () => void }) {
  const { t } = useTranslation();
  const [dialog, setDialog] = useState<'settings' | 'keys' | null>(null);

  return (
    <div className={styles.menuBar}>
      {onBack && <Button aria-label={t("common.back")} title={t("common.back")} onClick={onBack}><ArrowLeft size={20} /></Button>}
      {children}
      <Button aria-label={t("settings.title")} onClick={() => setDialog('settings')}>
        <Settings size={20} aria-hidden="true" />
      </Button>
      {dialog === 'settings' && (
        <SettingsDialog onClose={() => setDialog(null)} onOpenHotkeys={() => setDialog('keys')} />
      )}
      <HotkeysModal isOpen={dialog === 'keys'} onClose={() => setDialog(null)} />
    </div>
  );
}
