/** Итоги и осмотр доски. Порядок и места определяет источник данных. */
import { useTranslation } from 'react-i18next';
import { Clock, Crown, Handshake } from 'lucide-react';
import type { ScoreCategoryDefinition } from '@fiefdom/shared/game/scoreCategories';
import { useLayoutEffect, useRef, useState } from "react";
import styles from './GameOverScreen.module.css';
import { ResultsTable, type ResultRow } from "./ResultsTable";
import { Button } from '../common/Button';
import { Modal } from '../common/Modal';
import layout from '../common/designSystem.module.css';
import ChevronDownIcon from '@/assets/svg/icon/chevron-down-icon.svg?react';

export function GameResultsView({ players, matchDuration, exitToLobby, scoreCategories }: {
  players: readonly ResultRow[];
  scoreCategories?: readonly ScoreCategoryDefinition[];
  matchDuration: number | null;
  exitToLobby: () => void;
}) {
  const { t } = useTranslation();
  const formatTime = (seconds: number): string => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  // 👁️ Состояние свёрнутости
  const [isCollapsed, setIsCollapsed] = useState(false);

  const collapsedRef = useRef<HTMLDivElement>(null);
  const inspectRef = useRef<HTMLButtonElement>(null);
  const previous = useRef(isCollapsed);
  useLayoutEffect(() => {
    if (previous.current === isCollapsed) return;
    previous.current = isCollapsed;
    (isCollapsed ? collapsedRef.current : inspectRef.current)?.focus({ preventScroll: true });
  }, [isCollapsed]);

  const winner = players[0];
  const winners = players.filter(p => p.place === 1);
  const isDraw = winners.length > 1;
  const winnerNames = winners.map(p => p.name).join(', ');
  const [confirmExit, setConfirmExit] = useState(false);

  if (isCollapsed) {
    return (
      <div
        ref={collapsedRef} className={styles.gameOverCollapsed}
        onClick={() => {
          setIsCollapsed(false);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setIsCollapsed(false);
          }
        }}
        role="button"
        tabIndex={0}
        title={t("results.expand")}
      >
        {/* 🏆 Краткая информация о победителе */}
        <div className={styles.collapsedInfo}>
          <span className={styles.resultIcon}>
            {isDraw ? <Handshake size={20} aria-hidden="true" /> : <Crown size={20} aria-hidden="true" />}
          </span>
          <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 }}>
            <span className={styles.collapsedLabel}>
              {isDraw ? t('results.drawShort', { count: winners.length }) : t("results.winner")}
            </span>
            <span className={styles.collapsedWinner} title={winnerNames}>
              {winnerNames}
            </span>
          </div>
          <div className={styles.collapsedScore}>
            {winner.score}
            <span className={styles.scoreSuffix}>{t("game.pointShort")}</span>
          </div>
        </div>

        {/* ⏱️ Время матча */}
        {matchDuration !== null && (
          <div className={styles.collapsedDuration}>
            <Clock size={16} aria-hidden="true" /> {formatTime(matchDuration)}
          </div>
        )}

        {/* 🌟 Визуальный индикатор разворачивания (стрелка вниз) */}
        <div className={styles.collapsedChevron} aria-hidden="true">
          <ChevronDownIcon />
        </div>
      </div>
    );
  }

  // 🎬 РАЗВЁРНУТЫЙ ЭКРАН
  return (
    <div className={styles.gameOverOverlay}>
      <div className={`${styles.gameOverContainer} ${layout.modalLayout}`}>
        <h1 className={styles.gameOverTitle}>{t("results.title")}</h1>
        <div className={layout.modalBody} tabIndex={0}>
          <div className={styles.leader}>
            {isDraw ? <Handshake size={26} aria-hidden="true" /> : <Crown size={26} aria-hidden="true" />}
            <strong title={winnerNames}>{isDraw ? t('results.draw', { count: winners.length }) : winnerNames}</strong>
            <b>{t('results.points', { score: winner.score })}</b>
          </div>
          {matchDuration !== null && <small>{t('results.duration', { time: formatTime(matchDuration) })}</small>}
          <div data-notices />
          <ResultsTable players={players} scoreCategories={scoreCategories} />
        </div>
        <footer className={styles.resultActions}>
          <Button ref={inspectRef} title={t("results.inspectHint")} onClick={() => setIsCollapsed(true)}>
            {t("results.inspect")}
          </Button>
          <Button variant="primary" onClick={() => setConfirmExit(true)}>
            {t("results.leave")}
          </Button>
        </footer>
        {confirmExit && (
          <Modal confirm title={t("results.leaveConfirm")} onClose={() => setConfirmExit(false)}
            actions={<Button variant="primary" onClick={exitToLobby}>{t("common.leave")}</Button>}>
            {t("results.lose")}
          </Modal>
        )}
      </div>
    </div>
  );
}
