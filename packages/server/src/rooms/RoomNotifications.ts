/** Отправляет системные уведомления участникам комнаты с фоновым или отключённым клиентом. */
import { sendNotification } from 'web-push';
import { gamePushKinds, type GamePushKind, type GamePushSubscription } from '@fiefdom/shared/protocol/events';
import type { PlayerConnection } from '../state/PlayerConnection';

const { VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY } = process.env;
const vapid = VAPID_SUBJECT && VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY
  ? { subject: VAPID_SUBJECT, publicKey: VAPID_PUBLIC_KEY, privateKey: VAPID_PRIVATE_KEY }
  : undefined;
export const pushPublicKey = vapid?.publicKey ?? null;

// Принимаем только публичные HTTPS-эндпоинты известных провайдеров браузеров.
const providers = ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'push.services.mozilla.com'];
const endpointAllowed = (value: string): boolean => {
  if (typeof value !== 'string' || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.port && !url.username && !url.password && !url.hash &&
      (providers.includes(url.hostname) || /^[a-z0-9-]+[.]push[.]apple[.]com$/.test(url.hostname) ||
       /^[a-z0-9-]+[.]notify[.]windows[.]com$/.test(url.hostname));
  } catch {
    return false;
  }
};

const copy = {
  ru: { turn: 'Ваш ход!', time: 'Время заканчивается', start: 'Партия началась',
    finish: 'Партия завершена', ready: 'Все готовы. Можно начинать!' },
  en: { turn: 'Your turn!', time: 'Time is running out', start: 'The game has started',
    finish: 'The game has ended', ready: 'Everyone is ready. Start the game!' },
};

type Device = { subscription: GamePushSubscription; sent: Map<GamePushKind, { id: string; at: number }> };

export class RoomNotifications {
  private devices = new Map<string, Map<string, Device>>();
  constructor(private roomId: string, private players: Map<string, PlayerConnection>) {}

  subscribe(playerId: string, input: unknown): boolean {
    const value = input as GamePushSubscription | null | undefined;
    if (!vapid || !value || !endpointAllowed(value.endpoint) ||
        typeof value.keys?.p256dh !== 'string' || !/^[\w-]{87}$/.test(value.keys.p256dh) ||
        typeof value.keys.auth !== 'string' || !/^[\w-]{22}$/.test(value.keys.auth) ||
        !Array.isArray(value.events) || value.events.length > gamePushKinds.length ||
        !value.events.every(event => gamePushKinds.includes(event)) ||
        (value.language !== 'ru' && value.language !== 'en')) return false;
    const entries = this.devices.get(playerId) ?? new Map<string, Device>();
    if (!entries.has(value.endpoint) && entries.size >= 4) return false;
    const sent = entries.get(value.endpoint)?.sent ?? new Map();
    entries.set(value.endpoint, { subscription: value, sent });
    this.devices.set(playerId, entries);
    return true;
  }

  unsubscribe(playerId: string, endpoint: string) {
    this.devices.get(playerId)?.delete(endpoint);
  }

  remove(playerId: string) { this.devices.delete(playerId); }

  send(playerId: string, kind: GamePushKind, eventId: string, seconds = 0, place = 0) {
    const player = this.players.get(playerId);
    if (!vapid || !player || (!player.isDisconnected && player.foreground)) return;
    const entries = this.devices.get(playerId);
    const now = Date.now();
    for (const [endpoint, device] of entries ?? []) {
      const { subscription, sent } = device;
      const last = sent.get(kind);
      if (!subscription.events.includes(kind) || last?.id === eventId ||
          (kind === 'ready' && last && now - last.at < 30_000)) continue;
      sent.set(kind, { id: eventId, at: now });
      const ru = subscription.language === 'ru';
      const body = place ? (ru ? 'Ваше место: ' : 'Your place: ') + place :
        seconds ? (ru ? 'Время на часах: ' : 'Time on your clock: ') + Math.floor(seconds / 60) + ':' +
          String(seconds % 60).padStart(2, '0') : undefined;
      const ttl = kind === 'time' ? Math.min(seconds, 30) : kind === 'turn' ? 20 : 120;
      const payload = JSON.stringify({ title: copy[subscription.language][kind], body, room: this.roomId,
        expires: now + ttl * 1000 });
      // Ошибка доставки не меняет игровой результат и не останавливает цикл.
      void Promise.resolve().then(() => sendNotification(subscription, payload, {
        vapidDetails: vapid, TTL: ttl, urgency: kind === 'finish' || kind === 'ready' ? 'normal' : 'high',
        topic: 'fiefdom-' + this.roomId + '-' + kind, timeout: 5000,
      })).catch((error: { statusCode?: number }) => {
        if ((error.statusCode === 404 || error.statusCode === 410) && entries?.get(endpoint) === device) entries.delete(endpoint);
      });
    }
  }
}
