/** Главное меню, вход в игровые режимы. */

import { useTranslation } from 'react-i18next';
import { Hexagon } from 'lucide-react';
import { useMemo } from 'react';
import { useGameStore } from '@/state/useGameStore';
import { useHotkeys } from '@/ui/hotkeys/useHotkeys';
import { HOTKEY_DEFINITIONS } from '../hotkeys/hotkeys';
import { getSaveMeta, SAVE_KEYS } from '@/state/gameSaveManager';
import { requestNetworkPushPermission } from '@/pwa/pushSettings';

import { Button } from '../common/Button';
import { MainMenuView } from './MainMenuView';

export const MainMenu = () => {
    const { t } = useTranslation();
    const playerName = useGameStore(s => s.playerName);
    const playerColor = useGameStore(s => s.playerColor);
    const setPlayerName = useGameStore(s => s.setPlayerName);
    const setPlayerColor = useGameStore(s => s.setPlayerColor);
    const loadLocalGame = useGameStore(s => s.loadLocalGame);
    const resumeSession = useGameStore(s => s.resumeSession);
    const localSaveMeta = useMemo(() => {
        return getSaveMeta(SAVE_KEYS.LOCAL);
    }, []);

    const activeGame = useGameStore(s => s.activeGame);
    const reconnectError = useGameStore(s => s.reconnectError);
    const setReconnectError = useGameStore(s => s.setReconnectError);
    const isConnected = useGameStore(s => s.isConnected);
    const connectionError = useGameStore(s => s.connectionError);
    const resumableRoom = isConnected ? activeGame : null;
    const setLobbyScreen = useGameStore(s => s.setLobbyScreen);

    // Флаг восстановления живёт в store и общий для всех точек входа.
    const isReconnecting = useGameStore(s => s.isReconnectingToRoom);
    const clearError = () => {
        if (reconnectError) setReconnectError(null);
    };

    const handleContinueGame = () => {
        if (isReconnecting) return;
        clearError();

        // Сетевой режим восстанавливается общим действием store.
        if (resumableRoom) {
            void resumeSession(resumableRoom.roomId);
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
        if (!isConnected || isReconnecting) return;
        clearError();
        setLobbyScreen('networkLobby');
        void requestNetworkPushPermission().catch(() => undefined);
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
        networkDisabledReason={isReconnecting ? t('connection.joining') : !isConnected ? t(connectionError ?? 'connection.noServer') : null}
        pending={isReconnecting} error={reconnectError ? t(reconnectError) : null}
        onProfile={(name, color) => { clearError(); setPlayerName(name); setPlayerColor(color); }}
        onLocal={handleLocalGame} onNetwork={handleNetworkGame} onResume={handleContinueGame}
        devTools={import.meta.env.DEV && <>
            <Button aria-label="Geometry Lab" title="Geometry Lab (F2)" onClick={() => setLobbyScreen('geometrySandbox')}><Hexagon size={20} aria-hidden="true" /></Button>
        </>} />;
};
