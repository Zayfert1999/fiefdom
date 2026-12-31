/** Карточка игрока показывает подтверждённые значения с учётом этапа презентации. */
import { useTranslation } from 'react-i18next';
import { baseScoreCategories, getCategoryPoints, type ScoreCategoryDefinition } from '@fiefdom/shared/game/scoreCategories';
import { scoreCategoryPresentation } from './scoreCategoryPresentation';
import { Modal } from '../common/Modal';
import { WifiOff } from 'lucide-react';
import { Fragment, memo, useId, useState, useEffect, useRef } from 'react';
import { formatClock } from '@fiefdom/shared/game/fischerClock';
import type { Player } from '@fiefdom/shared/game/types';
import Meeple from '@/assets/svg/meeples/meeple.svg?react';
import styles from './game.module.css';



interface PlayerCardProps {
    reaction?: import('@fiefdom/shared/protocol/events').Reaction | undefined;
    player: Pick<Player, 'id' | 'name' | 'color' | 'score' | 'inventory' | 'pointsByCategory'>;
    scoreCategories?: readonly ScoreCategoryDefinition[];
    pendingPoints?: number;
    pendingCategories?: Partial<Player['pointsByCategory']>;
    pendingUnits?: ReadonlyMap<string, number>;
    inspected: boolean;
    onInspect: (id: string | null) => void;
    isActive: boolean;
    isSelf: boolean;
    isDisconnected: boolean;
    /** Основное время партии, сек (0 — таймера нет) */
    baseSeconds: number;
    /** Банк игрока на момент clockReceivedAt, мс (null — часов нет) */
    clockBankMs: number | null;
    clockReceivedAt: number;
    /** Часы этого игрока идут сейчас */
    clockRunning: boolean;
    /** У игрока закончилось время: он больше не ходит, а наблюдает */
    isSpectator: boolean;
}

/** Остаток времени игрока на момент now (у игрока с идущими часами — с учётом тикающего времени) */
const bankAt = (bankMs: number, receivedAt: number, running: boolean, now: number): number =>
    Math.max(0, running ? bankMs - (now - receivedAt) : bankMs);

export const HudPlayerCard = memo(({ player, scoreCategories = baseScoreCategories, reaction, pendingPoints = 0, pendingCategories, pendingUnits, onInspect, inspected, isActive, isSelf, isDisconnected, baseSeconds, clockBankMs, clockReceivedAt, clockRunning, isSpectator }: PlayerCardProps) => {
  const { t } = useTranslation();
    const id = useId();
    // Авторитетный запас уже включает возврат. В HUD и карточке он виден после исчезновения фигуры.
    const visibleUnits = Object.entries(player.inventory).map(([type, unit]) => ({
        type,
        available: Math.max(0, unit.available - (pendingUnits?.get(type) ?? 0)),
        initialCount: unit.initialCount,
    }));
    const totalUnits = visibleUnits.reduce((total, unit) => total + unit.available, 0);

    // Часы показываем у всех игроков, если в партии есть таймер
    const hasTimer = clockBankMs !== null && baseSeconds > 0;
    const timerTotal = baseSeconds;

    // 🌟 ПЛАВНЫЕ ЧАСЫ
    // Показываем остаток банка (мс). У игрока с идущими часами остаток досчитывается
    // от момента получения снимка (rAF); у остальных — статичное значение банка.
    const [displayMs, setDisplayMs] = useState<number>(clockBankMs ?? 0);
    const rafRef = useRef<number | null>(null);

    useEffect(() => {
        if (!hasTimer || clockBankMs === null) {
            setDisplayMs(0);
            return;
        }

        // Часы стоят: просто показываем банк
        if (!clockRunning) {
            setDisplayMs(clockBankMs);
            return;
        }

        const animate = () => {
            const remaining = bankAt(clockBankMs, clockReceivedAt, true, Date.now());
            // Текст меняется раз в секунду, рамке достаточно десяти шагов в секунду.
            setDisplayMs(Math.ceil(remaining / 100) * 100);
            if (remaining > 0) {
                rafRef.current = requestAnimationFrame(animate);
            }
        };
        rafRef.current = requestAnimationFrame(animate);

        return () => {
            if (rafRef.current) cancelAnimationFrame(rafRef.current);
        };
    }, [hasTimer, clockBankMs, clockReceivedAt, clockRunning]);

    // Рамка показывает долю от основного времени (банк может превышать его за счёт инкремента)
    const displayProgress = hasTimer ? Math.min(100, (displayMs / (timerTotal * 1000)) * 100) : 0;

    const isLowTime = hasTimer && displayMs > 0 && displayMs <= 30_000;

    return (
        <>
            <button
                type="button"
                onClick={() => onInspect(player.id)}
                aria-label={t(isDisconnected ? 'game.playerDetailsOffline' : isSpectator ? 'game.playerDetailsSpectating' : 'game.playerDetails', { name: player.name, count: totalUnits })}
                className={`${styles.playerCard} ${isActive ? styles.playerCardActive : ''
                    } ${isDisconnected ? styles.playerCardDisconnected : ''}`}
                style={isActive && hasTimer ? {
                    background: `linear-gradient(#233029,#233029) padding-box, conic-gradient(var(--ui-accent) ${displayProgress}%, #536050 0) border-box`,
                    border: "2px solid transparent", boxShadow: "none",
                } : undefined}
                aria-current={isActive ? "step" : undefined}
                title={isDisconnected ? t('game.nameDisconnected', { name: player.name }) : player.name}
            >
                {reaction && (
                    <span className={styles.reaction} role="img" aria-label={reaction}
                        style={{ borderColor: player.color }}>{reaction}</span>
                )}
                {/* Индикатор отключения */}
                {isDisconnected && (
                    <span className={styles.disconnectBadge} title={t("game.playerDisconnected")}><WifiOff size={16} aria-hidden="true" /></span>
                )}

                {/* Цветовой индикатор */}
                <span
                    className={styles.playerColor}
                    style={{ backgroundColor: player.color }}
                />

                {/* Имя игрока */}
                <span className={`${styles.playerName} ${isSelf ? styles.playerNameSelf : ''}`}>
                    {player.name}
                </span>

                {/* Статистика */}
                <span className={styles.playerScore}>{player.score - pendingPoints}</span>
                <span className={styles.playerStats}>
                    <span title={t("game.reserve")} className={styles.playerUnits}>
                        <Meeple width={18} height={18} viewBox="8 8 34 34" aria-hidden="true" />{totalUnits}
                    </span>
                    {isDisconnected || isSpectator ? (
                        <span className={styles.playerStatus}>{isDisconnected ? t("game.offline") : t("game.spectating")}</span>
                    ) : !hasTimer && <span className={styles.playerClock} title={t("game.untimedHint")}>∞</span>}
                    {hasTimer && !isSpectator && !isDisconnected && (
                        <span
                            className={`${styles.playerClock} ${clockRunning ? styles.playerClockRunning : ''} ${isLowTime ? styles.playerClockLow : ''}`}
                            title={t("game.timeRemaining")}
                        >
                            {formatClock(displayMs)}
                        </span>
                    )}
                </span>
            </button>
            {inspected && (
                <Modal title={t("game.player")} onClose={() => onInspect(null)}>
                    <h3 className={styles.detail}><i className={styles.playerColor} style={{ backgroundColor: player.color }} />{player.name}</h3>
                    <dl className={styles.breakdown}>
                        <dt>{t("game.time")}</dt><dd>{hasTimer ? formatClock(displayMs) : t("game.untimed")}</dd>
                    </dl>
                    <small>{isDisconnected ? t("game.offline") : isSpectator ? t("game.spectating") : isActive ? t("game.playingTurn") : t("game.waitingTurn")}</small>
                    <section className={styles.playerDetailSection} aria-labelledby={`${id}-units`}>
                        <div className={styles.playerDetailHeading}>
                            <h4 id={`${id}-units`}>{t("game.pieces")}</h4>
                            <span>{t("game.availableTotal")}</span>
                        </div>
                        <dl className={styles.breakdown}>
                            {visibleUnits.map(({ type, available, initialCount }) => (
                                <Fragment key={type}>
                                    <dt>{t('units.' + type, { defaultValue: type })}</dt><dd>{available} / {initialCount}</dd>
                                </Fragment>
                            ))}
                        </dl>
                    </section>
                    <section className={styles.playerDetailSection} aria-labelledby={`${id}-score`}>
                        <h4 id={`${id}-score`}>{t("game.score")}</h4>
                        <dl className={styles.breakdown}>
                            {scoreCategories.map(({ id: category }) => {
                                const { icon: Icon, label } = scoreCategoryPresentation(category);
                                return (
                                    <Fragment key={category}>
                                        <dt className={styles.detailCategory}><Icon size={16} aria-hidden="true" />{t(label, { defaultValue: category })}</dt>
                                        <dd>{getCategoryPoints(player.pointsByCategory, category) - (pendingCategories?.[category] ?? 0)}</dd>
                                    </Fragment>
                                );
                            })}
                            <dt className={styles.detailTotal}>{t("game.total")}</dt><dd className={styles.detailTotal}>{player.score - pendingPoints}</dd>
                        </dl>
                    </section>
                </Modal>
            )}
        </>
    );
});

HudPlayerCard.displayName = 'HudPlayerCard';
