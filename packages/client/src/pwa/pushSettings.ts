/** Хранит предпочтения Web Push и передаёт подписку только серверу текущей комнаты. */
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { gamePushKinds, type GamePushKind } from '@fiefdom/shared/protocol/events';
import { getSocket } from '@/network/socket';
import { i18n } from '@/i18n';

interface PushSettings { enabled: boolean; events: GamePushKind[] }
export const usePushSettings = create<PushSettings>()(persist<PushSettings>(
  () => ({ enabled: false, events: [...gamePushKinds] }),
  { name: 'fiefdom.push.v1' },
));

let registration: ServiceWorkerRegistration | undefined;
export const usePushAvailability = create<{ key: string | null; ready: boolean }>(() => ({ key: null, ready: false }));

export function supportsPush() {
  return window.isSecureContext && 'Notification' in window && 'PushManager' in window && 'serviceWorker' in navigator;
}

if (typeof window !== 'undefined' && supportsPush()) {
  void navigator.serviceWorker.ready.then(value => {
    registration = value;
    usePushAvailability.setState({ ready: true });
  });
}

export async function refreshPushConfig() {
  if (!supportsPush()) return;
  const socket = getSocket();
  if (!socket.connected) return;
  const key = await socket.timeout(3000).emitWithAck('push:config').catch(() => null);
  usePushAvailability.setState({ key });
}

export async function syncPushSubscription() {
  if (!registration || !usePushSettings.getState().enabled || Notification.permission !== 'granted') return;
  const socket = getSocket();
  const socketId = socket.id;
  const current = await registration.pushManager.getSubscription();
  const json = current?.toJSON();
  const settings = usePushSettings.getState();
  if (!settings.enabled || !json?.endpoint || !json.keys?.p256dh || !json.keys.auth ||
      !socket.connected || socket.id !== socketId) return;
  await socket.timeout(3000).emitWithAck('push:subscribe', {
    endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
    events: settings.events, language: i18n.resolvedLanguage === 'ru' ? 'ru' : 'en',
  }).catch(() => false);
}

export async function setPushEnabled(enabled: boolean) {
  const { key } = usePushAvailability.getState();
  if (enabled) {
    if (!registration || !key || await Notification.requestPermission() !== 'granted') return false;
    await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    usePushSettings.setState({ enabled: true });
    return true;
  }
  usePushSettings.setState({ enabled: false });
  const subscription = await registration?.pushManager.getSubscription();
  if (subscription) {
    const socket = getSocket();
    if (socket.connected) void socket.timeout(2000).emitWithAck('push:unsubscribe', subscription.endpoint).catch(() => undefined);
    await subscription.unsubscribe();
  }
  return true;
}
