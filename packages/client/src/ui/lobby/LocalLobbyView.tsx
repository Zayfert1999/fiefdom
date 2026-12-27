/** Настройки игроков и запуск локальной партии. */
import { useTranslation } from 'react-i18next';
import { Plus, X, Pencil, Castle, Play } from 'lucide-react';
import { useState } from 'react';
import type { useGameStore } from '@/state/useGameStore';
import { SessionSettings } from '@/ui/lobby/SessionSettings';
import { TimeControlSettings } from '@/ui/lobby/TimeControlSettings';
import { ExpansionSettings } from './ExpansionSettings';
import { setPreferredGameConfig, usePreferredGameConfig } from '@/state/preferredGameConfig';
import { MenuBar } from '../common/MenuBar';
import { LobbyPlayerRow } from '@/ui/lobby/LobbyPlayerRow';
import { ColorPicker } from '../common/ColorPicker';
import { Modal } from '../common/Modal';
import styles from './lobby.module.css';

type LobbyState = ReturnType<typeof useGameStore.getState>;
type Props = Pick<LobbyState,
  'lobbyPlayers' | 'showRegions' | 'showDeadCells' | 'enabledDeckView' | 'addPlayer' | 'removePlayer' | 'renamePlayer' | 'startGame' | 'toggleRegions' | 'toggleDeadCells' | 'toggleDeckView' | 'setLobbyScreen' | 'localTimeControl' | 'setLocalTimeControl'
> & { updatePlayers: (players: LobbyState["lobbyPlayers"]) => void; };

export function LocalLobbyView({
  lobbyPlayers, showRegions, showDeadCells, enabledDeckView, addPlayer, removePlayer, renamePlayer, startGame, toggleRegions, toggleDeadCells, toggleDeckView, setLobbyScreen, localTimeControl, setLocalTimeControl, updatePlayers
}: Props) {
  const { t } = useTranslation();

  // 🌟 Состояние inline-редактирования
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState('');

  const [colorId, setColorId] = useState<string | null>(null);
  const gameConfig = usePreferredGameConfig();
  const target = lobbyPlayers.find(player => player.id === colorId);
  const canStart = lobbyPlayers.length >= 2;
  const canAdd = lobbyPlayers.length < 5;

  // 🌟 Начало редактирования
  const handleStartEdit = (player: typeof lobbyPlayers[0]) => {
    setEditingId(player.id);
    setEditingValue(player.name);
  };

  // 🌟 Сохранение имени
  const handleSaveEdit = (id: string) => {
    if (editingValue.trim()) {
      renamePlayer(id, editingValue);
    }
    setEditingId(null);
    setEditingValue('');
  };

  // 🌟 Отмена редактирования
  const handleCancelEdit = () => {
    setEditingId(null);
    setEditingValue('');
  };
  // 🌟 Возврат в главное меню
  const handleBackToMainMenu = () => {
    setLobbyScreen('modeSelect');
  };

  return (
    <div className={`fief-ui ${styles.overlay}`}>
      <MenuBar onBack={handleBackToMainMenu} />
      {target && (
        <Modal title={t("lobby.playerColor")} onClose={() => setColorId(null)}>
          <ColorPicker value={target.color}
            taken={lobbyPlayers.filter(p => p.id !== target.id).map(p => p.color)}
            onChange={color => {
              // Меняем только черновик состава до старта, независимо от профиля и сетевой комнаты.
              updatePlayers(lobbyPlayers.map(p => p.id === target.id ? { ...p, color } : p));
              setColorId(null);
            }} />
          <p>{t("lobby.colorsTaken")}</p>
        </Modal>
      )}
      <div className={`${styles.card} ${styles.local}`}>
        {/* Заголовок */}
        <h1 className={styles.title}>{t("lobby.local")}</h1>

        <div className={styles.localContent}>
          {/* Список игроков */}
          <div>
            <h3 className={styles.sectionTitle}>
              {t("lobby.players")} {lobbyPlayers.length}/5
            </h3>

            <div className={styles.playersList}>
              {lobbyPlayers.map((player, index) => {
                const isEditing = editingId === player.id;
                // 🌟 Удалять можно только игроков начиная с третьего (индекс 2)
                const canRemoveThis = index >= 2;

                return (
                  <LobbyPlayerRow key={player.id}>
                    <button aria-label={t('lobby.playerColorNamed', { name: player.name })} onClick={() => setColorId(player.id)}>
                      <span className={styles.playerColor} style={{ backgroundColor: player.color }} />
                    </button>

                    {/* Имя (кликабельное) или input для редактирования */}
                    {isEditing ? (
                      <input
                        aria-label={t("lobby.playerName")}
                        autoFocus
                        type="text"
                        value={editingValue}
                        onChange={(e) => setEditingValue(e.target.value)}
                        onBlur={() => handleSaveEdit(player.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleSaveEdit(player.id);
                          if (e.key === 'Escape') handleCancelEdit();
                        }}
                        maxLength={20}
                        className={styles.editInput}
                      />
                    ) : (
                      <button
                        onClick={() => handleStartEdit(player)}
                        className={`${styles.playerName} ${styles.editable}`}
                        title={t("lobby.renamePlayer")}
                      >
                        <span>{player.name}</span><Pencil size={16} aria-hidden="true" />
                      </button>
                    )}

                    {/* Кнопка удаления (только если >2 игроков) */}
                    {canRemoveThis && (
                      <button
                        onClick={() => removePlayer(player.id)}
                        className={styles.removeButton}
                        title={t("lobby.removePlayer")}
                      >
                        <X size={20} />
                      </button>
                    )}
                  </LobbyPlayerRow>
                );
              })}
            </div>

            {/* Кнопка добавления игрока */}
            {canAdd && (
              <button onClick={addPlayer} className={styles.addButton}>
                <Plus size={20} /> {t("lobby.addPlayer")}
              </button>
            )}
          </div>

          <div>
            <h3 className={styles.sectionTitle}><Castle size={20} aria-hidden="true" /> {t("lobby.baseGame")}</h3>
            <TimeControlSettings value={localTimeControl} onChange={setLocalTimeControl} allowDisable />
            <ExpansionSettings value={gameConfig} onChange={setPreferredGameConfig} />
            <SessionSettings
              showRegions={showRegions}
              showDeadCells={showDeadCells}
              enabledDeckView={enabledDeckView}
              onToggleRegions={toggleRegions}
              onToggleDeadCells={toggleDeadCells}
              onToggleDeckView={toggleDeckView}
            />
          </div>
        </div>
        <button onClick={() => startGame(gameConfig)} disabled={!canStart} className={styles.buttonSuccess}>
          <Play size={20} fill="currentColor" aria-hidden="true" /> {canStart ? t("lobby.start") : t("lobby.minimumPlayers")}
        </button>
      </div>
    </div>
  );
}
