// 🌟 Общие хелперы сетевых обработчиков: имена игроков, подписи для toast-ов.

import { i18n } from '@/i18n';
import { useGameStore } from '@/state/useGameStore';

export const CONNECTION_TOAST = 'connection';

/** Я ли это? */
export function isMe(playerId: string): boolean {
  return useGameStore.getState().playerId === playerId;
}
/**
 * Имя игрока по id: сначала из игры, затем из списка лобби.
 * Если игрока уже нет в сторе — нейтральное «Игрок».
 */
export function getPlayerName(playerId: string): string {
  const state = useGameStore.getState();
  return (
    state.players.find((p) => p.id === playerId)?.name ??
    state.networkLobbyPlayers.find((p) => p.id === playerId)?.name ??
    i18n.t('game.player')
  );
}
