// packages/client/src/ui/game/GameOverScreen.tsx
// 🏁 Экран конца игры: победитель, статистика, продолжительность матча.
// Свёрнутая плашка заменяет GameHUD в конце игры.

import { useMemo } from 'react';
import { useGameStore } from '@/state/useGameStore';
import { GameResultsView } from './GameResultsView';

export const GameOverScreen = () => {
  // ============================================
  // 🎯 Селекторы
  // ============================================
  const players = useGameStore(s => s.players);
  const exitToLobby = useGameStore(s => s.exitToLobby);
  const gameStartTime = useGameStore(s => s.gameStartTime);
  const gameEndTime = useGameStore(s => s.gameEndTime);

  // ============================================
  // ⏱️ Продолжительность матча (зафиксирована при конце игры)
  // ============================================
  const matchDuration = useMemo(() => {
    if (gameStartTime === null || gameEndTime === null) return 0;
    return Math.max(0, Math.floor((gameEndTime - gameStartTime) / 1000));
  }, [gameStartTime, gameEndTime]);

  const sortedPlayers = [...players].sort((a, b) => b.score - a.score);
  return <GameResultsView exitToLobby={exitToLobby} matchDuration={gameStartTime === null ? null : matchDuration}
    players={sortedPlayers.map(player => ({
      ...player, place: sortedPlayers.findIndex(p => p.score === player.score) + 1,
    }))} />;
};
