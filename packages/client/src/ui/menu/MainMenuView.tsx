/** Общее представление главного меню. Профиль и навигация передаются вызывающим экраном. */
import { useTranslation } from 'react-i18next';
import { RulesDialog } from '../common/RulesDialog';
import { InstallApp } from '../../pwa/InstallApp';
import { BookOpen, ChevronDown, ChevronRight, Users, Play, Globe } from 'lucide-react';
import { useState } from 'react';
import { MenuBar } from '../common/MenuBar';
import { ColorPicker } from '../common/ColorPicker';
import '@/theme/tokens.css';
import { BrandLockup } from '../common/BrandLockup';
import { Button } from '../common/Button';
import { Modal } from '../common/Modal';
import styles from './menu.module.css';
import type { ReactNode } from 'react';
const MAX_NAME_LENGTH = 20;
export function MainMenuView({ playerName, playerColor, networkDisabledReason, pending, description, error, onDismissError, devTools,
    onProfile, onLocal, onNetwork, onResume }: {
    playerName: string; playerColor: string; networkDisabledReason: string | null;
    pending?: boolean; description?: string | null; error?: string | null; onDismissError: () => void; devTools?: ReactNode;
    onProfile: (name: string, color: string) => void; onLocal: () => void; onNetwork: () => void; onResume: () => void;
}) {
  const { t } = useTranslation();
    const [rules, setRules] = useState(false);
    const [profile, setProfile] = useState(false);
    const [tempName, setTempName] = useState(playerName);
    const [draftColor, setDraftColor] = useState(playerColor);
    const saveProfile = () => {
        if (!tempName.trim() || tempName.length > MAX_NAME_LENGTH) return;
        onProfile(tempName.trim(), draftColor);
        setProfile(false);
    };
    return (
        <main className={`fief-ui ${styles.home}`}>
            <MenuBar>
                <Button className={styles.profileButton} onClick={() => {
                    setTempName(playerName);
                    setDraftColor(playerColor);
                    setProfile(true);
                }} aria-label={t("menu.profileLabel")}>
                    <i className={styles.profileDot} style={{ backgroundColor: playerColor }} aria-hidden="true" /><span>{playerName || t("menu.profile")}</span>
                    <ChevronDown className={styles.profileChevron} size={16} strokeWidth={2.25} aria-hidden="true" />
                </Button>
                {devTools && <div className={styles.devLinks}>{devTools}</div>}
            </MenuBar>
            <section className={styles.menu}>
                <BrandLockup />
                {Boolean(description) && (
                    <Button variant="primary" pending={pending} onClick={onResume}>
                        <Play aria-hidden="true" />
                        <span>{pending ? t("connection.joining") : t("common.resume")}
                            <small>{description}
                            </small>
                        </span>
                    <ChevronRight aria-hidden="true" /></Button>
                )}
                {error && <Modal title={t("errors.recoveryTitle")} onClose={onDismissError} actions={description && <Button variant="primary" onClick={onResume} pending={pending}>{t("common.repeat")}</Button>}>{error}</Modal>}
                <Button variant={description ? 'secondary' : 'primary'} onClick={onLocal}>
                    <Users aria-hidden="true" />
                    {t("lobby.local")}
                <ChevronRight aria-hidden="true" /></Button>
                <Button onClick={onNetwork} disabled={networkDisabledReason !== null}
                    className={networkDisabledReason ? styles.networkUnavailable : undefined}
                    aria-label={t("lobby.online")} aria-describedby={networkDisabledReason ? "network-unavailable-reason" : undefined}>
                    <Globe aria-hidden="true" />
                    <span>{t("lobby.online")}
                        {networkDisabledReason && <small id="network-unavailable-reason">{networkDisabledReason}</small>}
                    </span>
                <ChevronRight aria-hidden="true" /></Button>
                <Button variant="quiet" className={styles.guide} onClick={() => setRules(true)}><BookOpen aria-hidden="true" />{t("rules.title")}</Button>
            </section>
            {rules && <RulesDialog onClose={() => setRules(false)} />}
            <footer>
              <div className={styles.links}>
              <InstallApp />
              <nav className={styles.community} aria-label={t("menu.community")}>
                <a href="https://github.com/Zayfert1999/fiefdom" target="_blank" rel="noopener noreferrer"><svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-3 19.5v-2c-2 .4-2.5-.8-3-1.6l-1-.9c1-.7 2 .3 2.5 1 .5.6 1 .7 1.7.4l.5-1.2C6 16.8 5 15 5 12.5c0-1 .4-2 1-2.6-.3-1-.3-2 .1-3 1.3 0 2.4.7 3 1 2-.5 3.8-.5 5.8 0 1-.7 2-1 3-1 .4 1 .4 2 .1 3 .6.7 1 1.6 1 2.6 0 2.5-1 4.3-4.7 4.7.6.6.7 1.3.7 2v2.3A10 10 0 0 0 12 2Z"/></svg>GitHub</a>
                <Button disabled title={t("menu.inviteUnavailable")}>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path fillRule="evenodd" d="M20.3 4.4a20 20 0 0 0-5-1.6l-.6 1.3a19 19 0 0 0-5.4 0l-.6-1.3a20 20 0 0 0-5 1.6C.5 9.2-.3 13.9.1 18.5a20 20 0 0 0 6.1 3.1l1.3-2.1a12 12 0 0 1-2-1l.5-.4a14.5 14.5 0 0 0 12 0l.5.4a12 12 0 0 1-2 1l1.3 2.1a20 20 0 0 0 6.1-3.1c.4-5.3-.9-10-3.6-14.1ZM8.1 15.6a2.1 2.45 0 1 1 0-4.9 2.1 2.45 0 1 1 0 4.9Zm7.8 0a2.1 2.45 0 1 1 0-4.9 2.1 2.45 0 1 1 0 4.9Z" />
                  </svg>
                  Discord
                </Button>
              </nav>
              </div>
            </footer>
            {profile && <Modal className={styles.profileDialog} title={t("menu.profile")} onClose={() => setProfile(false)}
                actions={(
                    <Button variant="primary" disabled={!tempName.trim() || tempName.length > MAX_NAME_LENGTH} onClick={saveProfile}>{t("common.done")}</Button>
                )}>
                <input aria-label={t("lobby.playerName")} type="text" value={tempName} onChange={e => setTempName(e.target.value)}
                        onKeyDown={e => { if (e.key === 'Enter') saveProfile(); }}
                        maxLength={MAX_NAME_LENGTH} />
                <p>{t("menu.preferredColor")}</p>
                <ColorPicker value={draftColor} onChange={setDraftColor} />
            </Modal>}
        </main>
    );
};
