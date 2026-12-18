/** Общий браузер комнат. Подписку и команды предоставляет родитель экрана. */
import { Users, ChevronRight, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { useGameStore } from '@/state/useGameStore';
import type { RoomInfo } from '@fiefdom/shared/protocol/events';
import { formatTimeControl } from '@fiefdom/shared/game/fischerClock';

import { MenuBar } from '../common/MenuBar';
import lobbyStyles from '@/ui/lobby/lobby.module.css';
import styles from '@/ui/lobby/roomBrowser.module.css';

/** Защита от двойного клика: столько кнопки «Войти» остаются заблокированными */
const JOIN_COOLDOWN_MS = 2000;

interface RoomBrowserProps extends Pick<ReturnType<typeof useGameStore.getState>,
  'connectionError' | 'roomList' | 'playerName' | 'playerColor' | 'startRoomBrowsing' | 'stopRoomBrowsing' | 'refreshRoomList' | 'joinRoom'> {
  children: React.ReactNode;
  onBack: () => void;
  onCreate: () => void;
}

type RoomStatus = 'open' | 'full' | 'playing';

const getStatus = (room: RoomInfo): RoomStatus => {
  if (room.isPlaying) return 'playing';
  if (room.playerCount >= room.maxPlayers) return 'full';
  return 'open';
};

const STATUS_LABEL: Record<RoomStatus, string> = {
  open: 'Набор игроков',
  full: 'Заполнена',
  playing: 'Идёт игра',
};


export const RoomBrowser = ({
  onBack, onCreate, children, roomList, connectionError, playerName: profileName, playerColor: profileColor,
  startRoomBrowsing, stopRoomBrowsing, refreshRoomList, joinRoom,
}: RoomBrowserProps) => {
  const [joiningId, setJoiningId] = useState<string | null>(null);
  const cooldownTimer = useRef<number | null>(null);

  // 🌟 Подписка на время жизни экрана (StrictMode: subscribe → unsubscribe → subscribe — корректно)
  useEffect(() => {
    startRoomBrowsing();
    return () => stopRoomBrowsing();
  }, [startRoomBrowsing, stopRoomBrowsing]);

  // Таймер блокировки кнопки не должен пережить компонент
  useEffect(() => {
    return () => {
      if (cooldownTimer.current !== null) window.clearTimeout(cooldownTimer.current);
    };
  }, []);

  const canJoin = profileName.trim().length > 0;

  const handleJoin = (room: RoomInfo) => {
    if (joiningId || !canJoin) return;

    setJoiningId(room.id);
    joinRoom(room.id, profileName.trim(), profileColor);

    // При успехе экран сменится на «ожидание» (компонент размонтируется).
    // При отказе сервера придёт toast с причиной — кнопка разблокируется.
    cooldownTimer.current = window.setTimeout(() => setJoiningId(null), JOIN_COOLDOWN_MS);
  };

  return (
    <div className={`fief-ui ${lobbyStyles.overlay}`}>
      <MenuBar onBack={onBack} />
      <div className={lobbyStyles.card}>
        <h2 className={lobbyStyles.title}>Сетевая игра</h2>
        {children}

        <div className={styles.toolbar}>
          <h3 className={lobbyStyles.sectionTitle}>Публичные комнаты</h3>
          <button
            type="button"
            className={styles.refreshButton}
            onClick={refreshRoomList}
            title="Обновить список" aria-label="Обновить список"
          >
            <RefreshCw size={18} aria-hidden="true" /> <span className={styles.refreshLabel}>Обновить</span>
          </button>
        </div>

        {roomList === null && (connectionError ? (
          <div role="alert" className={lobbyStyles.errorBox}>{connectionError} Обновите список комнат.</div>
        ) : (
          <div role="status" className={styles.placeholder}>Загружаем список комнат…</div>
        ))}

        {roomList !== null && roomList.length === 0 && (
          <div className={styles.placeholder}>
            Публичных комнат пока нет.
            <br />
            Создайте свою — она появится здесь, если не отмечена как приватная.
          </div>
        )}

        {roomList !== null && roomList.length > 0 && (
          <ul className={styles.list}>
            {roomList.map(room => {
              const status = getStatus(room);
              const joinable = status === 'open';
              const isJoining = joiningId === room.id;

              return (
                <li key={room.id}>
                  <button type="button" className={styles.row} disabled={!joinable || !canJoin || joiningId !== null}
                    onClick={() => handleJoin(room)}>
                    <Users size={20} aria-hidden="true" />
                    <span className={styles.info}>
                      <strong>{room.id}</strong>
                      <small>{room.hostName} · {formatTimeControl(room.timeControl)}</small>
                    </span>
                    <span className={styles.slots} aria-label={STATUS_LABEL[status]}>
                      {isJoining ? 'Вход…' : joinable ? room.playerCount + '/' + room.maxPlayers : STATUS_LABEL[status]}
                    </span>
                    <ChevronRight size={20} aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <button onClick={onCreate} className={lobbyStyles.buttonPrimary}>Создать комнату</button>
      </div>
    </div>
  );
};
