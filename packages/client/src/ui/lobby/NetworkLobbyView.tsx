/** Общее представление лобби для клиента и независимого предпросмотра. */
// 🌟 Сетевое лобби: создание/присоединение к комнате, ожидание игроков
import { useTranslation } from 'react-i18next';
import { logger } from '@/utils/logger';
import { Crown, UserMinus, Copy, Check, CircleAlert } from 'lucide-react';
import { useState, useEffect } from 'react';
import type { useGameStore } from '@/state/useGameStore';
import { SessionSettings } from '@/ui/lobby/SessionSettings';
import { RoomBrowser } from '@/ui/lobby/RoomBrowser';
import { TimeControlSettings } from '@/ui/lobby/TimeControlSettings';
import { ExpansionSettings } from './ExpansionSettings';
import { setPreferredGameConfig, usePreferredGameConfig } from '@/state/preferredGameConfig';
import { DEFAULT_TIME_CONTROL, normalizeTimeControl, type TimeControl } from '@fiefdom/shared/game/fischerClock';

// 🌟 Единый CSS-модуль для всех лобби
import { MenuBar } from '../common/MenuBar';
import { LobbyPlayerRow } from '@/ui/lobby/LobbyPlayerRow';
import { Modal } from '../common/Modal';
import { Button } from '../common/Button';
import { formatTimeControl } from './formatTimeControl';
import styles from '@/ui/lobby/lobby.module.css';

type LobbyState = ReturnType<typeof useGameStore.getState>;
type Props = Pick<LobbyState,
  'playerName' | 'playerColor' | 'isConnected' | 'connectionError' | 'roomId' | 'playerId' | 'networkLobbyPlayers' | 'isHost' | 'roomSettings' | 'createRoom' | 'joinRoom' | 'leaveRoom' | 'setReady' | 'setRoomGameConfig' | 'startNetworkGame' | 'kickPlayer' | 'roomList' | 'startRoomBrowsing' | 'stopRoomBrowsing' | 'refreshRoomList' | 'setLobbyScreen'
>;

export function NetworkLobbyView({
  playerName: profileName, playerColor: profileColor, isConnected, connectionError, roomId: currentRoomId, playerId, networkLobbyPlayers, isHost, roomSettings, createRoom, joinRoom, leaveRoom, setReady, setRoomGameConfig, startNetworkGame, kickPlayer, roomList, startRoomBrowsing, stopRoomBrowsing, refreshRoomList, setLobbyScreen
}: Props) {
  const { t } = useTranslation();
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
  const gameConfig = usePreferredGameConfig();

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
      logger.error('network', 'network-lobby-view-error', t("lobby.copyFailed"), { error });
      setCopyStatus('error');
      setTimeout(() => setCopyStatus('idle'), 2000);
    }
  };

  // 🔌 ЭКРАН ПОДКЛЮЧЕНИЯ
  if (!isConnected) {
    return (
      <div className={`fief-ui ${styles.overlay}`}>
        <div className={styles.card}>
          <h2 className={styles.title}>{t("connection.connectingShort")}</h2>
          {connectionError && (
            <div className={styles.errorBox}>
              {t("errors.label")} {t(connectionError)}
            </div>
          )}
          <p style={{ color: '#aaa', textAlign: 'center' }}>
            {t("connection.connectingServer")}
          </p>
          {!currentRoomId && <button className={styles.buttonSecondary} onClick={handleBackToMainMenu}>{t("common.back")}</button>}
        </div>
      </div>
    );
  }

  if (screen === 'create') {
    return (
      <div className={`fief-ui ${styles.overlay}`}>
        <MenuBar onBack={() => setScreen('browse')} />
        <div className={styles.card}>
          <h2 className={styles.title}>{t("lobby.createRoom")}</h2>

          <label className={styles.settingRow}>
            <input
              type="checkbox"
              checked={isPrivate}
              onChange={(e) => setIsPrivate(e.target.checked)}
              className={styles.settingCheckbox}
            />
            <span className={styles.settingLabel}>{t("lobby.privateRoomHint")}</span>
          </label>

          {/* Время на партию: слайдеры + пресеты (отключить таймер нельзя) */}
          <TimeControlSettings
            value={timeControl}
            onChange={(value) => setTimeControl(value ?? DEFAULT_TIME_CONTROL)}
          />
          <ExpansionSettings value={gameConfig} onChange={setPreferredGameConfig} />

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
            {t("lobby.create")}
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
        onBack={handleBackToMainMenu} onCreate={() => setScreen('create')}>
        <form className={styles.joinCode} onSubmit={event => { event.preventDefault(); if (roomId.length === 6) handleJoinRoom(); }}>
          <input aria-label={t("lobby.roomCode")} placeholder={t("lobby.roomCode")} value={roomId}
            onChange={e => setRoomId(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))} maxLength={6} className={styles.input} />
          <button type="submit" disabled={!profileName.trim() || roomId.length !== 6}>
            {t("lobby.join")}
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
          <Modal confirm title={confirmation === 'leave' ? t("lobby.leaveConfirm") : t("lobby.kickConfirm")}
            onClose={() => setConfirmation(null)}
            actions={<Button variant="primary" disabled={confirmation !== 'leave' && (!candidate || !isHost)}
              onClick={() => {
                if (confirmation === 'leave') leaveRoom();
                else if (candidate && isHost) kickPlayer(candidate.id);
                setConfirmation(null);
              }}>{confirmation === 'leave' ? t("common.leave") : t("lobby.kick")}</Button>}>
            {confirmation === 'leave' ? t("lobby.leaveHint") : candidate?.name ?? t("lobby.playerAlreadyLeft")}
          </Modal>
        )}
        <div className={`${styles.card} ${styles.waiting}`}>
          <div className={styles.roomContent}>
            <h2 className={styles.title}>{t("lobby.room")}</h2>

            {/* Код комнаты для друзей */}
            <div className={styles.roomCodeContainer}>
              <p className={styles.roomCode}>
                {t("lobby.roomCode")}
              </p>
              <div className={styles.roomCodeRow}>
                <strong className={styles.roomCodeValue}>{currentRoomId}</strong>
                <button
                  onClick={handleCopyRoomCode}
                  className={styles.copyButton}
                  title={t("lobby.copyCode")}
                >
                  {copyStatus === 'copied' ? <> <Check size={18} /> {t("lobby.copied")}</> : copyStatus === 'error' ? <><CircleAlert size={18} /> {t("errors.title")}</> : <><Copy size={18} /> {t("lobby.copy")}</>}
                </button>
              </div>
            </div>

            <h3 className={styles.sectionTitle}>{t("lobby.roomPlayers")} {networkLobbyPlayers.length}{roomSettings && "/" + roomSettings.maxPlayers}</h3>
            <div className={styles.playersList}>
              {networkLobbyPlayers.map(player => (
                <LobbyPlayerRow key={player.id} color={player.color} disconnected={player.isDisconnected}>
                  <span className={styles.playerName}>
                    <strong title={player.name}>{player.name}</strong>
                    {player.id === playerId && <span className={styles.playerBadge}>{t("common.you")}</span>}

                  </span>
                  <span className={`${styles.playerStatus} ${player.isReady && !player.isDisconnected ? styles.ready : styles.notReady}`}>
                    {player.isDisconnected ? t("game.offline") : player.isReady ? t("lobby.ready") : t("lobby.notReady")}
                  </span>

                  {/* 🌟 Кнопка кика (только для хоста, не для себя) */}
                  {player.isHost && <Crown size={20} aria-label={t("lobby.host")} className={styles.crown} />}
                  {isHost && player.id !== playerId && (
                    <button
                      className={styles.removeButton}
                      onClick={() => setConfirmation({ kick: player.id })}
                      title={t("lobby.kickPlayer")} aria-label={t('lobby.kickNamed', { name: player.name })}
                    >
                      <UserMinus size={20} />
                    </button>
                  )}
                </LobbyPlayerRow>
              ))}
            </div>

            {roomSettings && <small>{t("lobby.freeSlots")} {Math.max(0, roomSettings.maxPlayers - networkLobbyPlayers.length)}</small>}
            {roomSettings && (
              <p className={styles.roomInfo}>
                {t('lobby.timeSummary', { time: formatTimeControl(roomSettings.timeControl, t) })} ·{' '}
                {roomSettings.isPrivate ? t("lobby.private") : t("lobby.public")}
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
                ? t("lobby.unready")
                : t("lobby.ready")}
            </button>

            {!isHost && <small>{t("lobby.hostStarts")}</small>}
            {isHost && (
              <button
                onClick={startNetworkGame}
                disabled={!canStart}
                className={styles.buttonSuccess}
              >
                {t("lobby.start")}
              </button>
            )}
          </div>

          <button onClick={() => setConfirmation('leave')} className={styles.buttonSecondary}>
            {t("lobby.leave")}
          </button>
        </div>
      </div>
    );
  }

  return null;
}
