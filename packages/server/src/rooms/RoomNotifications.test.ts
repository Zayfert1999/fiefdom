/** Проверяет защиту подписок и доставку уведомлений после потери сокета. */
import { afterEach, expect, it, vi } from 'vitest';
import { PlayerConnection } from '../state/PlayerConnection';

const send = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => undefined));
vi.mock('web-push', () => ({ sendNotification: send }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  send.mockClear();
});

it('отклоняет чужой endpoint, молчит на переднем плане и отправляет одно событие после обрыва', async () => {
  vi.stubEnv('VAPID_SUBJECT', 'mailto:test@example.test');
  vi.stubEnv('VAPID_PUBLIC_KEY', 'test-public');
  vi.stubEnv('VAPID_PRIVATE_KEY', 'test-private');
  const { RoomNotifications } = await import('./RoomNotifications');
  const player = new PlayerConnection({ id: 'a', name: 'A', color: '#000000' }, null);
  const notifications = new RoomNotifications('ABCD23', new Map([[player.id, player]]));
  const subscription = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/test',
    keys: { p256dh: 'a'.repeat(87), auth: 'b'.repeat(22) },
    events: ['turn'], language: 'ru',
  };
  expect(notifications.subscribe(player.id, { ...subscription, endpoint: 'https://fcm.googleapis.com.example.test/' })).toBe(false);
  expect(notifications.subscribe(player.id, subscription)).toBe(true);
  notifications.send(player.id, 'turn', 'match:1');
  expect(send).not.toHaveBeenCalled();
  player.foreground = false;
  player.markDisconnected();
  expect(player.hasBackgroundGrace()).toBe(true);
  notifications.send(player.id, 'turn', 'match:1');
  notifications.send(player.id, 'turn', 'match:1');
  notifications.send(player.id, 'finish', 'match');
  await Promise.resolve();
  expect(send).toHaveBeenCalledTimes(1);
  expect(JSON.parse(send.mock.calls[0][1] as string)).toMatchObject({ title: 'Ваш ход!', room: 'ABCD23' });
  notifications.remove(player.id);
  notifications.send(player.id, 'turn', 'match:2');
  await Promise.resolve();
  expect(send).toHaveBeenCalledTimes(1);
});
