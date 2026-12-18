/** Главное меню, вход в игровые режимы. */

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

const plurals = new Intl.PluralRules('ru');
function quantity(count: number, one: string, few: string, many: string) {
    const form = plurals.select(count);
    return count + ' ' + (form === 'one' ? one : form === 'few' ? few : many);
}

export const MainMenu = () => {
    const playerName = useGameStore(s => s.playerName);
    const playerColor = useGameStore(s => s.playerColor);
    const setPlayerName = useGameStore(s => s.setPlayerName);
    const setPlayerColor = useGameStore(s => s.setPlayerColor);
    const loadLocalGame = useGameStore(s => s.loadLocalGame);

    // 🌟 НОВОЕ: проверяем локальное сохранение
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

        // ============================================
        // 🌟 ПРИОРИТЕТ 1: Сетевая игра
        // ============================================
        if (resumableRoom) {
            const saved = loadConnectionInfo();
            if (!saved) {
                console.warn('⚠️ [MainMenu] Нет сохранённой сессии для сетевой игры');
                setReconnectError('Сессия не найдена. Попробуйте войти заново.');
                return;
            }

            console.log(`🔄 [MainMenu] Продолжить сетевую игру в комнате ${resumableRoom.roomId}`);
            const socket = getSocket();
            if (!socket.connected) {
                setReconnectError('Нет подключения к серверу');
                return;
            }
            useGameStore.setState({ isReconnectingToRoom: true });

            socket.emit('lobby:reconnect', {
                playerId: saved.playerId,
                roomId: resumableRoom.roomId,
                sessionToken: saved.sessionToken,
            });

            // Страховка на случай, если сервер так и не ответил: снимаем «крутилку»
            // и говорим об этом явно (раньше кнопка молча «оживала» через 5 сек)
            setTimeout(() => {
                if (useGameStore.getState().isReconnectingToRoom) {
                    useGameStore.setState({ isReconnectingToRoom: false });
                    setReconnectError('Сервер не ответил. Попробуйте ещё раз.');
                }
            }, 8000);
            return;
        }

        // ============================================
        // 🌟 ПРИОРИТЕТ 2: Локальная игра
        // ============================================
        if (localSaveMeta) {
            console.log(`🔄 [MainMenu] Продолжить локальную игру (${localSaveMeta.playerCount} игроков)`);
            const success = loadLocalGame();
            if (!success) {
                setReconnectError('Не удалось загрузить сохранение');
                return;
            }
            console.log('✅ [MainMenu] Локальная игра восстановлена');
        }
    };

    const handleLocalGame = () => {
        clearError();
        console.log('🎮 [MainMenu] Локальная игра');
        useGameStore.getState().initLocalLobby(playerName, playerColor);
        setLobbyScreen('localLobby');
    };

    const handleNetworkGame = () => {
        if (!isConnected) return;
        clearError();
        console.log('🌐 [MainMenu] Сетевая игра');
        setLobbyScreen('networkLobby');
    };

    useHotkeys([{
        ...HOTKEY_DEFINITIONS.SHOW_GEOMETRY_SANDBOX,
        action: () => { clearError(); setLobbyScreen('geometrySandbox'); },
        enabled: import.meta.env.DEV,
    }]);

    const description = resumableRoom
        ? `Комната ${resumableRoom.roomId} · ${quantity(resumableRoom.playerCount, 'игрок', 'игрока', 'игроков')} · ${resumableRoom.gameStarted ? 'Игра идёт' : 'В лобби'}`
        : localSaveMeta && `Локальная партия · ${quantity(localSaveMeta.playerCount, 'игрок', 'игрока', 'игроков')} · ${quantity(localSaveMeta.deckRemaining, 'тайл', 'тайла', 'тайлов')}`;
    return <MainMenuView onDismissError={clearError} playerName={playerName} playerColor={playerColor} description={description}
        connection={isReconnecting ? 'reconnecting' : isConnected ? 'online' : 'offline'}
        pending={isReconnecting} error={reconnectError}
        onProfile={(name, color) => { clearError(); setPlayerName(name); setPlayerColor(color); }}
        onLocal={handleLocalGame} onNetwork={handleNetworkGame} onResume={handleContinueGame}
        devTools={import.meta.env.DEV && <>
            <Button aria-label="Geometry Lab" title="Geometry Lab (F2)" onClick={() => setLobbyScreen('geometrySandbox')}><Hexagon size={20} aria-hidden="true" /></Button>
        </>} />;
};
