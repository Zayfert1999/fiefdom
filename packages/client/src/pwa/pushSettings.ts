/** Хранит предпочтения Web Push и передаёт подписку только серверу текущей комнаты. */
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { gamePushKinds, type GamePushKind } from '@fiefdom/shared/protocol/events';
import { getSocket } from '@/network/socket';
import { i18n } from '@/i18n';

interface PushSettings { enabled: boolean; events: GamePushKind[] }
export const usePushSettings = create<PushSettings>()(persist<PushSettings>(
  () => ({ enabled: true, events: [...gamePushKinds] }),
  { name: 'fiefdom.push.v1' },
));

let registration: ServiceWorkerRegistration | undefined;
let pendingSubscription: Promise<PushSubscription> | undefined;
let changing = false;

const supported = typeof window !== 'undefined' && window.isSecureContext &&
  'Notification' in window && 'PushManager' in window && 'serviceWorker' in navigator;
export const usePushAvailability = create<{ key: string | null; ready: boolean; permission: NotificationPermission | null }>(() => ({
  key: null, ready: false, permission: supported ? Notification.permission : null,
}));

export function refreshPushPermission() {
  if (supported && usePushAvailability.getState().permission !== Notification.permission) {
    usePushAvailability.setState({ permission: Notification.permission });
  }
}

if (supported) {
  void navigator.serviceWorker.ready.then(value => {
    registration = value;
    usePushAvailability.setState({ ready: true });
  });
}

export async function refreshPushConfig() {
  if (!supported) return;
  const socket = getSocket();
  if (!socket.connected) return;
  const key = await socket.timeout(3000).emitWithAck('push:config').catch(() => null);
  usePushAvailability.setState({ key });
}

function ensureSubscription(worker: ServiceWorkerRegistration, key: string) {
  // Синхронизация и ручное включение используют одну подписку.
  pendingSubscription ??= worker.pushManager.getSubscription()
    .then(current => current ?? worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }))
    .finally(() => { pendingSubscription = undefined; });
  return pendingSubscription;
}

export async function syncPushSubscription() {
  if (!registration || !usePushSettings.getState().enabled || Notification.permission !== 'granted') return;
  const socket = getSocket();
  const socketId = socket.id;
  if (!socket.connected) return;
  const { key } = usePushAvailability.getState();
  const current = await (key ? ensureSubscription(registration, key) : registration.pushManager.getSubscription());
  const json = current?.toJSON();
  const settings = usePushSettings.getState();
  if (!settings.enabled || Notification.permission !== 'granted' || !json?.endpoint || !json.keys?.p256dh || !json.keys.auth ||
      !socket.connected || socket.id !== socketId) return;
  await socket.timeout(3000).emitWithAck('push:subscribe', {
    endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
    events: settings.events, language: i18n.resolvedLanguage === 'ru' ? 'ru' : 'en',
  }).catch(() => false);
}

export async function requestNetworkPushPermission() {
  if (!supported || Notification.permission !== 'default' || !usePushSettings.getState().enabled) return;
  // Вызываем запрос из обработчика нажатия «Сетевая игра», пока действует жест пользователя.
  await setPushEnabled(true);
}

export async function setPushEnabled(enabled: boolean) {
  if (changing) return;
  changing = true;
  try {
    if (enabled) {
      const { key } = usePushAvailability.getState();
      if (!registration || !key) return;
      const permission = Notification.permission === 'default'
        ? await Notification.requestPermission()
        : Notification.permission;
      if (permission !== 'granted') {
        usePushSettings.setState({ enabled: false });
        return;
      }
      await ensureSubscription(registration, key);
      usePushSettings.setState({ enabled: true });
      return;
    }

    usePushSettings.setState({ enabled: false });
    // Удаляем и подписку, создание которой уже началось в фоне.
    await pendingSubscription?.catch(() => undefined);
    const subscription = await registration?.pushManager.getSubscription();
    if (subscription) {
      const socket = getSocket();
      if (socket.connected) void socket.timeout(2000).emitWithAck('push:unsubscribe', subscription.endpoint).catch(() => undefined);
      await subscription.unsubscribe();
    }
  } finally {
    changing = false;
    refreshPushPermission();
  }
}
