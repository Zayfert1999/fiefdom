/** Подключает игровое состояние к представлению лобби. */
import { useGameStore } from '@/state/useGameStore';
import { NetworkLobbyView } from './NetworkLobbyView';

export function NetworkLobby() {
  const playerName = useGameStore(s => s.playerName);
  const playerColor = useGameStore(s => s.playerColor);
  const isConnected = useGameStore(s => s.isConnected);
  const connectionError = useGameStore(s => s.connectionError);
  const roomId = useGameStore(s => s.roomId);
  const playerId = useGameStore(s => s.playerId);
  const networkLobbyPlayers = useGameStore(s => s.networkLobbyPlayers);
  const isHost = useGameStore(s => s.isHost);
  const roomSettings = useGameStore(s => s.roomSettings);
  const createRoom = useGameStore(s => s.createRoom);
  const joinRoom = useGameStore(s => s.joinRoom);
  const leaveRoom = useGameStore(s => s.leaveRoom);
  const setReady = useGameStore(s => s.setReady);
  const setRoomGameConfig = useGameStore(s => s.setRoomGameConfig);
  const startNetworkGame = useGameStore(s => s.startNetworkGame);
  const kickPlayer = useGameStore(s => s.kickPlayer);
  const roomList = useGameStore(s => s.roomList);
  const startRoomBrowsing = useGameStore(s => s.startRoomBrowsing);
  const stopRoomBrowsing = useGameStore(s => s.stopRoomBrowsing);
  const refreshRoomList = useGameStore(s => s.refreshRoomList);
  const setLobbyScreen = useGameStore(s => s.setLobbyScreen);
  return <NetworkLobbyView {...{
    playerName, playerColor, isConnected, connectionError, roomId, playerId, networkLobbyPlayers, isHost, roomSettings, createRoom, joinRoom, leaveRoom, setReady, setRoomGameConfig, startNetworkGame, kickPlayer, roomList, startRoomBrowsing, stopRoomBrowsing, refreshRoomList, setLobbyScreen,
  }} />;
}
