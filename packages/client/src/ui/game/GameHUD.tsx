/** Игровой HUD показывает игроков и колоду, даёт доступ к общим настройкам через меню партии. */
import { useTranslation } from 'react-i18next';
import { BookOpen, Layers, Menu, Keyboard, LogOut, Settings } from 'lucide-react';
import { useState, useEffect, useMemo, memo, lazy, Suspense } from 'react';
import { createPortal } from 'react-dom';
import { useGameStore } from '@/state/useGameStore';
import { countPendingUnitReturns } from '@/state/slices/presentationSlice';
import { useHotkeysModal } from '@/ui/hotkeys/useHotkeysModal';
import { useDeckModal } from '@/ui/game/useDeckModal';
import { useHotkeys } from '@/ui/hotkeys/useHotkeys';
import { HOTKEY_DEFINITIONS } from '../hotkeys/hotkeys';
import { ErrorBoundary } from '@/ui/common/ErrorBoundary';
import { Modal } from '../common/Modal';
import { Button } from '../common/Button';
import { SettingsDialog } from '../common/SettingsDialog';
import { RulesDialog } from '../common/RulesDialog';
import styles from '@/ui/game/game.module.css';
import { ReactionPicker, useReactions } from './Reactions';
import { HudPlayerCard } from './HudPlayerCard';

// Ленивые импорты модалок
const HotkeysModal = lazy(() => import('@/ui/hotkeys/HotkeysModal').then(m => ({ default: m.HotkeysModal })));
const DeckModal = lazy(() => import('@/ui/game/DeckModal').then(m => ({ default: m.DeckModal })));

export const GameHUD = () => {
  const { t } = useTranslation();
    const [inspected, inspect] = useState<string | null>(null);
    const [timerHost, setTimerHost] = useState<HTMLSpanElement | null>(null);
    const [menu, setMenu] = useState<'game' | 'exit' | 'settings' | 'rules' | null>(null);
    // 🎯 Селекторы
    const pending = useGameStore(s => s.pendingScore);
    const pendingCategories = useGameStore(s => s.pendingCategories);
    const ghosts = useGameStore(s => s.ghostMeeples);
    const pendingUnits = useMemo(() => countPendingUnitReturns(ghosts), [ghosts]);
    const players = useGameStore(s => s.players);
    const currentTurn = useGameStore(s => s.currentTurn);
    const phase = useGameStore(s => s.phase);
    const totalTiles = useGameStore(s => s.totalTiles);
    const roomId = useGameStore(s => s.roomId);
    const playerId = useGameStore(s => s.playerId);
    const networkLobbyPlayers = useGameStore(s => s.networkLobbyPlayers);
    const isConnected = useGameStore(s => s.isConnected);
    const isReconnecting = useGameStore(s => s.isReconnecting);
    const enabledDeckView = useGameStore(s => s.enabledDeckView);
    const scoreCategories = useGameStore(s => s.content?.scoreCategories);
    const expansions = useGameStore(s => s.content?.expansions);
    // 🕐 Шахматные часы: онлайн — настройка комнаты, локально — настройка партии (null = без таймера)
    const clockSnapshot = useGameStore(s => s.clockSnapshot);
    const timedOutPlayerIds = useGameStore(s => s.timedOutPlayerIds);
    const timeControl = useGameStore(s =>
        s.roomId !== null ? (s.roomSettings?.timeControl ?? null) : s.gameTimeControl
    );
    const exitToLobby = useGameStore(s => s.exitToLobby);

    // 🎴 Колода
    // Остаток колоды приходит из стора: локально — deck.length, онлайн — deckCount от сервера
    // (формула «всего − на доске − в руке» врала после пропущенных и выброшенных тайлов)
    const deckRemaining = useGameStore(s => s.deckCount);

    const reactionRoom = isConnected && !isReconnecting && phase !== 'lobby' && phase !== 'gameOver' ? roomId : null;
    const reactions = useReactions(reactionRoom);

    // ⌨️ Модалки и хоткеи
    const hotkeysModal = useHotkeysModal();
    const deckModal = useDeckModal();
    const canOpenDeck = enabledDeckView && phase !== 'lobby' && phase !== 'gameOver' && phase !== 'endTurn';

    useHotkeys([
        { ...HOTKEY_DEFINITIONS.SHOW_HOTKEYS, action: hotkeysModal.toggle, allowInDialog: hotkeysModal.isOpen, enabled: !deckModal.isOpen && phase !== 'lobby' },
        {
            ...HOTKEY_DEFINITIONS.SHOW_DECK,
            action: deckModal.toggle,
            allowInDialog: deckModal.isOpen,
            enabled: deckModal.isOpen || (!hotkeysModal.isOpen && canOpenDeck),
        },
    ]);

    // Панели читают только подтверждённые данные партии.
    return (
        <>
            {/* ============================================
          🌟 ОСНОВНОЙ HUD (компактный блок по центру)
          ============================================ */}
            {menu === 'exit' && (
                <Modal confirm title={t("game.leaveMenuConfirm")} onClose={() => setMenu('game')}
                    actions={<Button variant="primary" onClick={exitToLobby}>{t("common.leave")}</Button>}>
                    {t("game.loseTurn")}
                </Modal>
            )}
            {(menu === 'game' || menu === 'settings' || menu === 'rules') && (
                <Modal title={t("game.menu")} onClose={() => setMenu(null)}
                    actions={<Button onClick={() => setMenu('exit')}><LogOut size={20} /> {t("game.leave")}</Button>}>
                    <div className={styles.menuActions}>
                        <Button variant="primary" onClick={() => setMenu(null)}>{t("common.resume")}</Button>
                        <small>{t('game.matchTime')} · <span ref={setTimerHost} /></small>
                        <Button onClick={() => setMenu('rules')}><BookOpen size={20} aria-hidden="true" /> {t("rules.title")}</Button>
                        <Button onClick={() => setMenu('settings')}><Settings size={20} aria-hidden="true" /> {t("settings.title")}</Button>
                        <Button onClick={() => { setMenu(null); hotkeysModal.open(); }}><Keyboard size={20} /> {t("settings.controls")}</Button>
                    </div>
                </Modal>
            )}
            {menu === 'rules' && <RulesDialog expansions={expansions ?? []} onClose={() => setMenu('game')} />}
            {menu === 'settings' && (
                <SettingsDialog onClose={() => setMenu('game')} onOpenHotkeys={() => {
                    setMenu(null);
                    hotkeysModal.open();
                }} />
            )}
            <div className={styles.gameHud}>
                {reactionRoom && playerId && <ReactionPicker key={reactionRoom} disabled={reactions.has(playerId)} />}
                <div className={styles.topRow}>
                    <button className={styles.deckWidget} data-camera-occluder aria-label={t('game.deckCount', { remaining: deckRemaining, total: totalTiles })} disabled={!canOpenDeck}
                        onClick={deckModal.open} title={canOpenDeck ? t("game.viewDeckHotkey") : enabledDeckView ? t("game.turnEnding") : t("game.deckDisabled")}>
                        <Layers size={20} strokeWidth={1.75} aria-hidden="true" />
                        <span className={styles.deckCount}>{deckRemaining}</span>
                        <span className={styles.deckTotal}>/ {totalTiles}</span>
                    </button>
                    <GameTimer host={timerHost} />
                    <div className={styles.controlsSection} data-camera-occluder>
                        {roomId !== null && <span className={`${styles.connectionDot} ${isReconnecting ? styles.connectionDotReconnecting : !isConnected ? styles.connectionDotOffline : ''}`}
                          title={isConnected ? t("game.online") : t("game.offline")} />}
                        <button className={styles.controlButton} onClick={() => setMenu('game')} aria-label={t("game.menu")}><Menu size={20} aria-hidden="true" /></button>
                    </div>
                </div>
                <div className={styles.playersSection} data-camera-occluder data-count={players.length}>
                    {players.map((player, index) => (
                        <HudPlayerCard key={player.id} player={player} scoreCategories={scoreCategories} reaction={reactions.get(player.id)}
                            pendingPoints={pending[player.id]} pendingCategories={pendingCategories[player.id]}
                            pendingUnits={pendingUnits.get(player.id)} onInspect={inspect} inspected={inspected === player.id}
                            isActive={currentTurn === index} isSelf={roomId !== null && player.id === playerId}
                            isDisconnected={networkLobbyPlayers.some(p => p.id === player.id && p.isDisconnected)}
                            baseSeconds={timeControl?.baseSeconds ?? 0}
                            clockBankMs={timeControl && clockSnapshot ? clockSnapshot.banksMs[player.id] ?? null : null}
                            clockReceivedAt={clockSnapshot?.receivedAt ?? 0}
                            clockRunning={clockSnapshot?.activePlayerId === player.id}
                            isSpectator={timedOutPlayerIds.includes(player.id)} />
                    ))}
                </div>
            </div>

            {/* ============================================
          📦 МОДАЛКИ
          ============================================ */}
            <Suspense fallback={null}>
                <ErrorBoundary name="HotkeysModal">
                    <HotkeysModal isOpen={hotkeysModal.isOpen} onClose={hotkeysModal.close} />
                </ErrorBoundary>
                <ErrorBoundary name="DeckModal">
                    {enabledDeckView && (
                        <DeckModal isOpen={deckModal.isOpen} onClose={deckModal.close} />
                    )}
                </ErrorBoundary>
            </Suspense>
        </>
    );
};

// ⏱️ ИЗОЛИРОВАННЫЙ ТАЙМЕР ИГРЫ
/**
 * Компонент вынесен отдельно, чтобы его ежесекундное обновление
 * НЕ вызывало перерендер всего GameHUD.

 * Логика:
 * - Локальная игра (gameStartTime === null): считаем от монтирования
 * - Сетевая игра: считаем от серверного времени старта
 */
const GameTimer = memo(({ host }: { host: HTMLSpanElement | null }) => {
  const gameStartTime = useGameStore(s => s.gameStartTime);
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {

    // 🌟 Локальная игра: считаем секунды от монтирования
    if (gameStartTime === null) {
      const interval = setInterval(() => {
        setElapsed(prev => prev + 1);
      }, 1000);
      return () => clearInterval(interval);
    }

    // 🌟 Сетевая игра: синхронизируемся с серверным временем
    const update = () => {
      const secs = Math.max(0, Math.floor((Date.now() - gameStartTime) / 1000));
      setElapsed(secs);
    };

    // Сразу вычисляем при монтировании
    update();
    const interval = setInterval(update, 1000);
    return () => clearInterval(interval);
  }, [gameStartTime]);

  // 🌟 Форматирование мм:сс
  const mins = Math.floor(elapsed / 60);
  const secs = elapsed % 60;
  const formatted = `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;

  // В диалоге показываем тот же счётчик без второго интервала и сброса времени.
  if (host) return createPortal(formatted, host);
  return null;
});

GameTimer.displayName = 'GameTimer';
