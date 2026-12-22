/** Карточка игрока показывает подтверждённые значения с учётом этапа презентации. */
/** Карточка игрока и рамка банка времени. Данные передаёт игра. */
import { Modal } from '../common/Modal';
import { WifiOff } from 'lucide-react';
import { memo, useState, useEffect, useRef } from 'react';
import { formatClock } from '@fiefdom/shared/game/fischerClock';
import type { Player } from '@fiefdom/shared/game/types';
import Meeple from '@/assets/svg/meeples/meeple.svg?react';
import styles from './game.module.css';



interface PlayerCardProps {
    reaction?: import('@fiefdom/shared/protocol/events').Reaction | undefined;
    player: Pick<Player, 'id' | 'name' | 'color' | 'score' | 'meepleCount' | 'pointsByCategory'>;
    pendingPoints?: number;
    pendingCategories?: Partial<Player['pointsByCategory']>;
    pendingMeeples?: number;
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

export const HudPlayerCard = memo(({ player, reaction, pendingPoints = 0, pendingCategories, pendingMeeples = 0, onInspect, inspected, isActive, isSelf, isDisconnected, baseSeconds, clockBankMs, clockReceivedAt, clockRunning, isSpectator }: PlayerCardProps) => {
    // 🌟 Очки, уже начисленные в состоянии, но ещё не «показанные» анимацией региона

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
                aria-label={`Статистика · ${player.name} · Миплов в запасе: ${Math.max(0, player.meepleCount - pendingMeeples)}${isDisconnected ? ' · Нет сети' : isSpectator ? ' · Наблюдает' : ''}`}
                className={`${styles.playerCard} ${isActive ? styles.playerCardActive : ''
                    } ${isDisconnected ? styles.playerCardDisconnected : ''}`}
                style={isActive && hasTimer ? {
                    background: `linear-gradient(#233029,#233029) padding-box, conic-gradient(var(--ui-accent) ${displayProgress}%, #536050 0) border-box`,
                    border: "2px solid transparent", boxShadow: "none",
                } : undefined}
                aria-current={isActive ? "step" : undefined}
                title={isDisconnected ? `${player.name} отключился` : player.name}
            >
                {reaction && (
                    <span className={styles.reaction} role="img" aria-label={reaction}
                        style={{ borderColor: player.color }}>{reaction}</span>
                )}
                {/* Индикатор отключения */}
                {isDisconnected && (
                    <span className={styles.disconnectBadge} title="Игрок отключился"><WifiOff size={16} aria-hidden="true" /></span>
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
                    <span title="Запас миплов" className={styles.playerMeeples}>
                        <Meeple width={18} height={18} viewBox="8 8 34 34" aria-hidden="true" />{Math.max(0, player.meepleCount - pendingMeeples)}
                    </span>
                    {isDisconnected || isSpectator ? (
                        <span className={styles.playerStatus}>{isDisconnected ? 'Нет сети' : 'Наблюдает'}</span>
                    ) : !hasTimer && <span className={styles.playerClock} title="Без ограничения времени">∞</span>}
                    {hasTimer && !isSpectator && !isDisconnected && (
                        <span
                            className={`${styles.playerClock} ${clockRunning ? styles.playerClockRunning : ''} ${isLowTime ? styles.playerClockLow : ''}`}
                            title="Остаток времени на партию"
                        >
                            {formatClock(displayMs)}
                        </span>
                    )}
                </span>
            </button>
            {inspected && (
                <Modal title="Игрок" onClose={() => onInspect(null)}>
                    <h3 className={styles.detail}><i className={styles.playerColor} style={{ backgroundColor: player.color }} />{player.name}</h3>
                    <dl className={styles.breakdown}>
                        <dt>Очки</dt><dd>{player.score - pendingPoints}</dd>
                        <dt>В запасе миплов</dt><dd>{Math.max(0, player.meepleCount - pendingMeeples)}</dd>
                        <dt>Время</dt><dd>{hasTimer ? formatClock(displayMs) : 'Без ограничения'}</dd>
                    </dl>
                    <small>{isDisconnected ? 'Нет сети' : isSpectator ? 'Наблюдает' : isActive ? 'Сейчас ходит' : 'Ожидает хода'}</small>
                    {(
                        <dl className={styles.breakdown}>
                            <dt>Города</dt><dd>{player.pointsByCategory.city - (pendingCategories?.city ?? 0)}</dd>
                            <dt>Дороги</dt><dd>{player.pointsByCategory.road - (pendingCategories?.road ?? 0)}</dd>
                            <dt>Монастыри</dt><dd>{player.pointsByCategory.monastery - (pendingCategories?.monastery ?? 0)}</dd>
                            <dt>Поля</dt><dd>{player.pointsByCategory.field - (pendingCategories?.field ?? 0)}</dd>
                        </dl>
                    )}
                </Modal>
            )}
        </>
    );
});

HudPlayerCard.displayName = 'HudPlayerCard';
