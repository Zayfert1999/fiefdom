/** Подключает игровое состояние к представлению лобби. */
import { useGameStore } from '@/state/useGameStore';
import { LocalLobbyView } from './LocalLobbyView';

export function Lobby() {
  const lobbyPlayers = useGameStore(s => s.lobbyPlayers);
  const showRegions = useGameStore(s => s.showRegions);
  const showDeadCells = useGameStore(s => s.showDeadCells);
  const enabledDeckView = useGameStore(s => s.enabledDeckView);
  const addPlayer = useGameStore(s => s.addPlayer);
  const removePlayer = useGameStore(s => s.removePlayer);
  const renamePlayer = useGameStore(s => s.renamePlayer);
  const startGame = useGameStore(s => s.startGame);
  const toggleRegions = useGameStore(s => s.toggleRegions);
  const toggleDeadCells = useGameStore(s => s.toggleDeadCells);
  const toggleDeckView = useGameStore(s => s.toggleDeckView);
  const setLobbyScreen = useGameStore(s => s.setLobbyScreen);
  const localTimeControl = useGameStore(s => s.localTimeControl);
  const setLocalTimeControl = useGameStore(s => s.setLocalTimeControl);
  return <LocalLobbyView {...{
    lobbyPlayers, showRegions, showDeadCells, enabledDeckView, addPlayer, removePlayer, renamePlayer, startGame, toggleRegions, toggleDeadCells, toggleDeckView, setLobbyScreen, localTimeControl, setLocalTimeControl,
  }} updatePlayers={players => useGameStore.setState({ lobbyPlayers: players })} />;
}
