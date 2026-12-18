/** Игровой HUD показывает игроков и колоду, даёт доступ к общим настройкам через меню партии. */
import { BookOpen, Layers, Menu, Keyboard, LogOut, Settings } from 'lucide-react';
import { useState, useEffect, useMemo, memo, lazy, Suspense } from 'react';
import { createPortal } from 'react-dom';
import { useGameStore } from '@/state/useGameStore';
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
import { HudPlayerCard } from './HudPlayerCard';

// Ленивые импорты модалок
const HotkeysModal = lazy(() => import('@/ui/hotkeys/HotkeysModal').then(m => ({ default: m.HotkeysModal })));
const DeckModal = lazy(() => import('@/ui/game/DeckModal').then(m => ({ default: m.DeckModal })));

export const GameHUD = () => {
    const [inspected, inspect] = useState<string | null>(null);
    const [timerHost, setTimerHost] = useState<HTMLSpanElement | null>(null);
    const [menu, setMenu] = useState<'game' | 'exit' | 'settings' | 'rules' | null>(null);
    // ============================================
    // 🎯 Селекторы
    // ============================================
    const pending = useGameStore(s => s.pendingScore);
    const pendingCategories = useGameStore(s => s.pendingCategories);
    const ghosts = useGameStore(s => s.ghostMeeples);
    const pendingMeeples = useMemo(() => {
        const counts = new Map<string, number>();
        for (const ghost of ghosts) counts.set(ghost.playerId, (counts.get(ghost.playerId) ?? 0) + 1);
        return counts;
    }, [ghosts]);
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
    // 🕐 Шахматные часы: онлайн — настройка комнаты, локально — настройка партии (null = без таймера)
    const clockSnapshot = useGameStore(s => s.clockSnapshot);
    const timedOutPlayerIds = useGameStore(s => s.timedOutPlayerIds);
    const timeControl = useGameStore(s =>
        s.roomId !== null ? (s.roomSettings?.timeControl ?? null) : s.gameTimeControl
    );
    const exitToLobby = useGameStore(s => s.exitToLobby);

    // ============================================
    // 🎴 Колода
    // ============================================
    // Остаток колоды приходит из стора: локально — deck.length, онлайн — deckCount от сервера
    // (формула «всего − на доске − в руке» врала после пропущенных и выброшенных тайлов)
    const deckRemaining = useGameStore(s => s.deckCount);

    // ============================================
    // ⌨️ Модалки и хоткеи
    // ============================================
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

    // ============================================
    // Панели читают только подтверждённые данные партии.
    return (
        <>
            {/* ============================================
          🌟 ОСНОВНОЙ HUD (компактный блок по центру)
          ============================================ */}
            {menu === 'exit' && (
                <Modal confirm title="Выйти в меню?" onClose={() => setMenu('game')}
                    actions={<Button variant="primary" onClick={exitToLobby}>Выйти</Button>}>
                    Прогресс текущего хода будет потерян.
                </Modal>
            )}
            {(menu === 'game' || menu === 'settings' || menu === 'rules') && (
                <Modal title="Меню партии" onClose={() => setMenu(null)}
                    actions={<Button onClick={() => setMenu('exit')}><LogOut size={20} /> Выйти из игры</Button>}>
                    <div className={styles.menuActions}>
                        <Button variant="primary" onClick={() => setMenu(null)}>Продолжить</Button>
                        <small>Время партии · <span ref={setTimerHost} /></small>
                        <Button onClick={() => setMenu('rules')}><BookOpen size={20} aria-hidden="true" /> Как играть?</Button>
                        <Button onClick={() => setMenu('settings')}><Settings size={20} aria-hidden="true" /> Настройки</Button>
                        <Button onClick={() => { setMenu(null); hotkeysModal.open(); }}><Keyboard size={20} /> Управление</Button>
                    </div>
                </Modal>
            )}
            {menu === 'rules' && <RulesDialog onClose={() => setMenu('game')} />}
            {menu === 'settings' && (
                <SettingsDialog onClose={() => setMenu('game')} onOpenHotkeys={() => {
                    setMenu(null);
                    hotkeysModal.open();
                }} />
            )}
            <div className={styles.gameHud}>
                <div className={styles.topRow}>
                    <button className={styles.deckWidget} data-camera-occluder aria-label={`Колода · ${deckRemaining} из ${totalTiles}`} disabled={!canOpenDeck}
                        onClick={deckModal.open} title={canOpenDeck ? 'Посмотреть колоду (D)' : enabledDeckView ? 'Завершение хода' : 'Просмотр колоды отключён'}>
                        <Layers size={20} strokeWidth={1.75} aria-hidden="true" />
                        <span className={styles.deckCount}>{deckRemaining}</span>
                        <span className={styles.deckTotal}>/ {totalTiles}</span>
                    </button>
                    <GameTimer host={timerHost} />
                    <div className={styles.controlsSection} data-camera-occluder>
                        {roomId !== null && <span className={`${styles.connectionDot} ${isReconnecting ? styles.connectionDotReconnecting : !isConnected ? styles.connectionDotOffline : ''}`}
                          title={isConnected ? 'Онлайн' : 'Нет сети'} />}
                        <button className={styles.controlButton} onClick={() => setMenu('game')} aria-label="Меню партии"><Menu size={20} aria-hidden="true" /></button>
                    </div>
                </div>
                <div className={styles.playersSection} data-camera-occluder data-count={players.length}>
                    {players.map((player, index) => (
                        <HudPlayerCard key={player.id} player={player}
                            pendingPoints={pending[player.id]} pendingCategories={pendingCategories[player.id]}
                            pendingMeeples={pendingMeeples.get(player.id)} onInspect={inspect} inspected={inspected === player.id}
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

// ============================================
// ⏱️ ИЗОЛИРОВАННЫЙ ТАЙМЕР ИГРЫ
// ============================================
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
    console.log(`⏱️ [GameTimer] Таймер запущен, gameStartTime=${gameStartTime}`);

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
