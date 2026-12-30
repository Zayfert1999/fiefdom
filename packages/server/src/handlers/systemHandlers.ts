/** Совместимость со старыми клиентами: ACK устаревшего запроса задержки. */

import type { GameServer, GameSocket } from '../types';
import { onSafe } from '../utils/socketUtils';

export function registerSystemHandlers(_io: GameServer, socket: GameSocket): void {
  // Новая сборка этот запрос не отправляет. Heartbeat Socket.IO работает независимо.
  onSafe(socket, 'net:ping', (ack) => {
    if (typeof ack === 'function') ack();
  });
}
