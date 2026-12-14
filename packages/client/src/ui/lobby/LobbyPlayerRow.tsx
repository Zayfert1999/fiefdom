/** Общая строка участника лобби. Права и обработчики передаются снаружи. */
import type { ReactNode } from 'react';
import styles from './lobby.module.css';

export function LobbyPlayerRow({ color, disconnected, className, children }: {
  color?: string; disconnected?: boolean; className?: string; children: ReactNode;
}) {
  return <div className={`${styles.playerRow} ${disconnected ? styles.disconnected : ''} ${className ?? ''}`}>
    {color && <span className={styles.playerColor} style={{ backgroundColor: color }} aria-hidden="true" />}
    {children}
  </div>;
}
