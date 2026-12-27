/** Общее представление лобби для клиента и независимого предпросмотра. */
// 🌟 Сетевое лобби: создание/присоединение к комнате, ожидание игроков
import { logger } from '@/utils/logger';
import { Crown, UserMinus, Copy, Check, CircleAlert } from 'lucide-react';
import { useState, useEffect } from 'react';
import type { useGameStore } from '@/state/useGameStore';
import { SessionSettings } from '@/ui/lobby/SessionSettings';
import { RoomBrowser } from '@/ui/lobby/RoomBrowser';
import { TimeControlSettings } from '@/ui/lobby/TimeControlSettings';
import { ExpansionSettings } from './ExpansionSettings';
import type { GameConfig } from '@fiefdom/shared/game/gameConfig';
import { DEFAULT_TIME_CONTROL, formatTimeControl, normalizeTimeControl, type TimeControl } from '@fiefdom/shared/game/fischerClock';

// 🌟 Единый CSS-модуль для всех лобби
import { MenuBar } from '../common/MenuBar';
import { LobbyPlayerRow } from '@/ui/lobby/LobbyPlayerRow';
import { Modal } from '../common/Modal';
import { Button } from '../common/Button';
import styles from '@/ui/lobby/lobby.module.css';

type LobbyState = ReturnType<typeof useGameStore.getState>;
type Props = Pick<LobbyState,
  'playerName' | 'playerColor' | 'isConnected' | 'connectionError' | 'roomId' | 'playerId' | 'networkLobbyPlayers' | 'isHost' | 'roomSettings' | 'createRoom' | 'joinRoom' | 'leaveRoom' | 'setReady' | 'setRoomGameConfig' | 'startNetworkGame' | 'kickPlayer' | 'roomList' | 'startRoomBrowsing' | 'stopRoomBrowsing' | 'refreshRoomList' | 'setLobbyScreen'
>;

export function NetworkLobbyView({
  playerName: profileName, playerColor: profileColor, isConnected, connectionError, roomId: currentRoomId, playerId, networkLobbyPlayers, isHost, roomSettings, createRoom, joinRoom, leaveRoom, setReady, setRoomGameConfig, startNetworkGame, kickPlayer, roomList, startRoomBrowsing, stopRoomBrowsing, refreshRoomList, setLobbyScreen
}: Props) {
  const [screen, setScreen] = useState<'browse' | 'create' | 'waiting'>('browse');
  const [confirmation, setConfirmation] = useState<{ kick: string } | 'leave' | null>(null);
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'error'>('idle');

  const [roomId, setRoomId] = useState('');
  const [isPrivate, setIsPrivate] = useState(false);
  // Часы Фишера: в онлайн-игре таймер обязателен (null здесь невозможен)
  const [timeControl, setTimeControl] = useState<TimeControl>(DEFAULT_TIME_CONTROL);
  const [showRegions, setShowRegions] = useState(true);
  const [showDeadCells, setShowDeadCells] = useState(true);
  const [enabledDeckView, setEnabledDeckView] = useState(true);
  const [gameConfig, setGameConfig] = useState<GameConfig>({ expansions: [] });

  // 🌟 Если уже в комнате — показываем экран ожидания
  useEffect(() => {
    if (currentRoomId && screen !== 'waiting') {
      setScreen('waiting');
    }
  }, [currentRoomId, screen]);

  // 🌟 Возврат в главное меню
  const handleBackToMainMenu = () => {
    setLobbyScreen('modeSelect');
  };

  const handleCreateRoom = () => {
    if (!profileName.trim()) return;
    createRoom(profileName.trim(), {
      gameConfig,
      isPrivate,
      // Слайдеры уже ограничивают диапазон; normalize — страховка (сервер всё равно перепроверит)
      timeControl: normalizeTimeControl(timeControl),
      maxPlayers: 5,
      // 🌟 Передаём настройки сессии по умолчанию
      showRegions,
      showDeadCells,
      enabledDeckView,
    }, profileColor);
  };

  const handleJoinRoom = () => {
    if (!profileName.trim() || !roomId.trim()) return;
    joinRoom(roomId.trim().toUpperCase(), profileName.trim(), profileColor);
  };

  // 📋 КОПИРОВАНИЕ КОДА КОМНАТЫ
  const handleCopyRoomCode = async () => {
    if (!currentRoomId) return;

    try {
      // 🌟 Пробуем современный Clipboard API
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(currentRoomId);
      } else {
        // 🌟 Фоллбек для не-безопасных контекстов (HTTP)
        const textArea = document.createElement('textarea');
        textArea.value = currentRoomId;
        textArea.style.position = 'fixed';
        textArea.style.left = '-9999px';
        textArea.style.top = '-9999px';
        document.body.appendChild(textArea);
        textArea.focus();
        textArea.select();
        document.execCommand('copy');
        document.body.removeChild(textArea);
      }
      setCopyStatus('copied');

      // 🌟 Сбрасываем статус через 2 секунды
      setTimeout(() => setCopyStatus('idle'), 2000);
    } catch (error) {
      logger.error('network', 'network-lobby-view-error', 'Не удалось скопировать код', { error });
      setCopyStatus('error');
      setTimeout(() => setCopyStatus('idle'), 2000);
    }
  };

  // 🔌 ЭКРАН ПОДКЛЮЧЕНИЯ
  if (!isConnected) {
    return (
      <div className={`fief-ui ${styles.overlay}`}>
        <div className={styles.card}>
          <h2 className={styles.title}>Подключение...</h2>
          {connectionError && (
            <div className={styles.errorBox}>
              Ошибка: {connectionError}
            </div>
          )}
          <p style={{ color: '#aaa', textAlign: 'center' }}>
            Подключение к серверу...
          </p>
          {!currentRoomId && <button className={styles.buttonSecondary} onClick={handleBackToMainMenu}>Назад</button>}
        </div>
      </div>
    );
  }

  if (screen === 'create') {
    return (
      <div className={`fief-ui ${styles.overlay}`}>
        <MenuBar onBack={() => setScreen('browse')} />
        <div className={styles.card}>
          <h2 className={styles.title}>Создать комнату</h2>

          <label className={styles.settingRow}>
            <input
              type="checkbox"
              checked={isPrivate}
              onChange={(e) => setIsPrivate(e.target.checked)}
              className={styles.settingCheckbox}
            />
            <span className={styles.settingLabel}>Приватная комната (скрыта из списка, вход по коду)</span>
          </label>

          {/* Время на партию: слайдеры + пресеты (отключить таймер нельзя) */}
          <TimeControlSettings
            value={timeControl}
            onChange={(value) => setTimeControl(value ?? DEFAULT_TIME_CONTROL)}
          />
          <ExpansionSettings value={gameConfig} onChange={setGameConfig} />

          {/*  Настройки сессии */}
          <SessionSettings
            showRegions={showRegions}
            showDeadCells={showDeadCells}
            enabledDeckView={enabledDeckView}
            onToggleRegions={() => setShowRegions(!showRegions)}
            onToggleDeadCells={() => setShowDeadCells(!showDeadCells)}
            onToggleDeckView={() => setEnabledDeckView(!enabledDeckView)}
          />

          <button
            onClick={handleCreateRoom}
            disabled={!profileName.trim()}
            className={styles.buttonPrimary}
          >
            Создать
          </button>

        </div>
      </div>
    );
  }

  // БРАУЗЕР КОМНАТ
  if (screen === 'browse') {
    return (
      <RoomBrowser connectionError={connectionError} roomList={roomList} playerName={profileName} playerColor={profileColor}
        startRoomBrowsing={startRoomBrowsing} stopRoomBrowsing={stopRoomBrowsing} refreshRoomList={refreshRoomList} joinRoom={joinRoom}
        onBack={handleBackToMainMenu} onCreate={() => {
          setGameConfig({ expansions: [] });
          setScreen('create');
        }}>
        <form className={styles.joinCode} onSubmit={event => { event.preventDefault(); if (roomId.length === 6) handleJoinRoom(); }}>
          <input aria-label="Код комнаты" placeholder="Код комнаты" value={roomId}
            onChange={e => setRoomId(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))} maxLength={6} className={styles.input} />
          <button type="submit" disabled={!profileName.trim() || roomId.length !== 6}>
            Войти
          </button>
        </form>
      </RoomBrowser>
    );
  }

  if (screen === 'waiting') {
    const candidate = confirmation && confirmation !== 'leave'
      ? networkLobbyPlayers.find(player => player.id === confirmation.kick) : null;
    const allReady = networkLobbyPlayers.every(p => p.isReady && !p.isDisconnected);
    const canStart = networkLobbyPlayers.length >= 2 && allReady;

    return (
      <div className={`fief-ui ${styles.overlay}`} data-screen="waiting">
        <MenuBar onBack={() => setConfirmation('leave')} />
        <div data-notices />
        {confirmation && (
          <Modal confirm title={confirmation === 'leave' ? 'Покинуть комнату?' : 'Исключить игрока?'}
            onClose={() => setConfirmation(null)}
            actions={<Button variant="primary" disabled={confirmation !== 'leave' && (!candidate || !isHost)}
              onClick={() => {
                if (confirmation === 'leave') leaveRoom();
                else if (candidate && isHost) kickPlayer(candidate.id);
                setConfirmation(null);
              }}>{confirmation === 'leave' ? 'Выйти' : 'Исключить'}</Button>}>
            {confirmation === 'leave' ? 'Для возвращения понадобится код комнаты.' : candidate?.name ?? 'Игрок уже вышел'}
          </Modal>
        )}
        <div className={`${styles.card} ${styles.waiting}`}>
          <div className={styles.roomContent}>
            <h2 className={styles.title}>Комната</h2>

            {/* Код комнаты для друзей */}
            <div className={styles.roomCodeContainer}>
              <p className={styles.roomCode}>
                Код комнаты
              </p>
              <div className={styles.roomCodeRow}>
                <strong className={styles.roomCodeValue}>{currentRoomId}</strong>
                <button
                  onClick={handleCopyRoomCode}
                  className={styles.copyButton}
                  title="Скопировать код комнаты"
                >
                  {copyStatus === 'copied' ? <> <Check size={18} /> Скопировано</> : copyStatus === 'error' ? <><CircleAlert size={18} /> Ошибка</> : <><Copy size={18} /> Копировать</>}
                </button>
              </div>
            </div>

            <h3 className={styles.sectionTitle}>Игроки в комнате · {networkLobbyPlayers.length}{roomSettings && "/" + roomSettings.maxPlayers}</h3>
            <div className={styles.playersList}>
              {networkLobbyPlayers.map(player => (
                <LobbyPlayerRow key={player.id} color={player.color} disconnected={player.isDisconnected}>
                  <span className={styles.playerName}>
                    <strong title={player.name}>{player.name}</strong>
                    {player.id === playerId && <span className={styles.playerBadge}>Вы</span>}

                  </span>
                  <span className={`${styles.playerStatus} ${player.isReady && !player.isDisconnected ? styles.ready : styles.notReady}`}>
                    {player.isDisconnected ? 'Нет сети' : player.isReady ? 'Готов' : 'Не готов'}
                  </span>

                  {/* 🌟 Кнопка кика (только для хоста, не для себя) */}
                  {player.isHost && <Crown size={20} aria-label="Хозяин комнаты" className={styles.crown} />}
                  {isHost && player.id !== playerId && (
                    <button
                      className={styles.removeButton}
                      onClick={() => setConfirmation({ kick: player.id })}
                      title="Исключить игрока" aria-label={`Исключить · ${player.name}`}
                    >
                      <UserMinus size={20} />
                    </button>
                  )}
                </LobbyPlayerRow>
              ))}
            </div>

            {roomSettings && <small>Свободных мест · {Math.max(0, roomSettings.maxPlayers - networkLobbyPlayers.length)}</small>}
            {roomSettings && (
              <p className={styles.roomInfo}>
                Время · {formatTimeControl(roomSettings.timeControl)} ·{' '}
                {roomSettings.isPrivate ? 'Приватная' : 'Публичная'}
              </p>
            )}
            {roomSettings && <ExpansionSettings value={roomSettings.gameConfig} onChange={isHost ? setRoomGameConfig : undefined} />}
          </div>
          <div className={styles.roomActions}>
            {/* Кнопка готовности */}
            <button
              onClick={() => {
                const me = networkLobbyPlayers.find(p => p.id === playerId);
                setReady(!me?.isReady);
              }}
              className={isHost ? styles.buttonSecondary : styles.buttonPrimary}
            >
              {networkLobbyPlayers.find(p => p.id === playerId)?.isReady
                ? 'Отменить готовность'
                : 'Готов'}
            </button>

            {!isHost && <small>Партию запускает хозяин комнаты</small>}
            {isHost && (
              <button
                onClick={startNetworkGame}
                disabled={!canStart}
                className={styles.buttonSuccess}
              >
                Начать игру
              </button>
            )}
          </div>

          <button onClick={() => setConfirmation('leave')} className={styles.buttonSecondary}>
            Покинуть комнату
          </button>
        </div>
      </div>
    );
  }

  return null;
}
