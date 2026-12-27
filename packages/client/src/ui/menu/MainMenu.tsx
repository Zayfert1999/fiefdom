/** Главное меню, вход в игровые режимы. */

import { useTranslation } from 'react-i18next';
import { logger } from '@/utils/logger';
import { Hexagon } from 'lucide-react';
import { useMemo } from 'react';
import { useGameStore } from '@/state/useGameStore';
import { useHotkeys } from '@/ui/hotkeys/useHotkeys';
import { HOTKEY_DEFINITIONS } from '../hotkeys/hotkeys';
import { getSaveMeta, SAVE_KEYS } from '@/state/gameSaveManager';
import { getSocket } from '@/network/socket';
import { loadConnectionInfo } from '@/network/persistence';  // 🌟 Используем persistence

import { Button } from '../common/Button';
import { MainMenuView } from './MainMenuView';

export const MainMenu = () => {
    const { t } = useTranslation();
    const playerName = useGameStore(s => s.playerName);
    const playerColor = useGameStore(s => s.playerColor);
    const setPlayerName = useGameStore(s => s.setPlayerName);
    const setPlayerColor = useGameStore(s => s.setPlayerColor);
    const loadLocalGame = useGameStore(s => s.loadLocalGame);
    const localSaveMeta = useMemo(() => {
        return getSaveMeta(SAVE_KEYS.LOCAL);
    }, []);

    const activeGame = useGameStore(s => s.activeGame);
    const reconnectError = useGameStore(s => s.reconnectError);
    const setReconnectError = useGameStore(s => s.setReconnectError);
    const isConnected = useGameStore(s => s.isConnected);
    const resumableRoom = isConnected ? activeGame : null;
    const setLobbyScreen = useGameStore(s => s.setLobbyScreen);

    // 🌟 Флаг «идёт восстановление» живёт в store: его сбрасывают и успех,
    // и отказ сервера (lobby:reconnect-success / lobby:reconnect-failed)
    const isReconnecting = useGameStore(s => s.isReconnectingToRoom);
    const clearError = () => {
        if (reconnectError) setReconnectError(null);
    };

    const handleContinueGame = () => {
        if (isReconnecting) return;
        clearError();

        // 🌟 ПРИОРИТЕТ 1: Сетевая игра
        if (resumableRoom) {
            const saved = loadConnectionInfo();
            if (!saved) {
                logger.warn('app', 'main-menu-warn', 'Нет сохранённой сессии для сетевой игры');
                setReconnectError('errors.sessionMissing');
                return;
            }
            const socket = getSocket();
            if (!socket.connected) {
                setReconnectError('connection.noServer');
                return;
            }
            useGameStore.setState({ isReconnectingToRoom: true });

            socket.emit('lobby:reconnect', {
                playerId: saved.playerId,
                roomId: resumableRoom.roomId,
                sessionToken: saved.sessionToken,
            });

            // Страховка на случай, если сервер так и не ответил: снимаем «крутилку»
            // и показываем ошибку.
            setTimeout(() => {
                if (useGameStore.getState().isReconnectingToRoom) {
                    useGameStore.setState({ isReconnectingToRoom: false });
                    setReconnectError('errors.resumeTimeout');
                }
            }, 8000);
            return;
        }

        // 🌟 ПРИОРИТЕТ 2: Локальная игра
        if (localSaveMeta) {
            const success = loadLocalGame();
            if (!success) {
                setReconnectError('errors.loadSave');
                return;
            }
        }
    };

    const handleLocalGame = () => {
        clearError();
        useGameStore.getState().initLocalLobby(playerName, playerColor);
        setLobbyScreen('localLobby');
    };

    const handleNetworkGame = () => {
        if (!isConnected) return;
        clearError();
        setLobbyScreen('networkLobby');
    };

    useHotkeys([{
        ...HOTKEY_DEFINITIONS.SHOW_GEOMETRY_SANDBOX,
        action: () => { clearError(); setLobbyScreen('geometrySandbox'); },
        enabled: import.meta.env.DEV,
    }]);

    const description = resumableRoom
        ? t('menu.resumeRoom', {
            code: resumableRoom.roomId,
            players: t('count.players', { count: resumableRoom.playerCount }),
            status: t(resumableRoom.gameStarted ? 'menu.inGame' : 'menu.inLobby'),
        })
        : localSaveMeta && t('menu.resumeLocal', {
            players: t('count.players', { count: localSaveMeta.playerCount }),
            tiles: t('count.tiles', { count: localSaveMeta.deckRemaining }),
        });
    return <MainMenuView onDismissError={clearError} playerName={playerName} playerColor={playerColor} description={description}
        connection={isReconnecting ? 'reconnecting' : isConnected ? 'online' : 'offline'}
        pending={isReconnecting} error={reconnectError ? t(reconnectError) : null}
        onProfile={(name, color) => { clearError(); setPlayerName(name); setPlayerColor(color); }}
        onLocal={handleLocalGame} onNetwork={handleNetworkGame} onResume={handleContinueGame}
        devTools={import.meta.env.DEV && <>
            <Button aria-label="Geometry Lab" title="Geometry Lab (F2)" onClick={() => setLobbyScreen('geometrySandbox')}><Hexagon size={20} aria-hidden="true" /></Button>
        </>} />;
};
