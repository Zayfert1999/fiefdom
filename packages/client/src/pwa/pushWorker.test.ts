/** Проверяет маршрутизацию системных уведомлений в рабочем шаблоне service worker. */
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, it, vi } from 'vitest';

it('открывает только страницу игры и отбрасывает просроченные сообщения', async () => {
  const handlers = new Map<string, (event: unknown) => void>();
  const showNotification = vi.fn(async () => {});
  const openWindow = vi.fn(async () => {});
  const matchAll = vi.fn<() => Promise<unknown[]>>(async () => []);
  const scope = 'https://example.test/fiefdom/';
  const source = readFileSync(new URL('../../scripts/worker.txt', import.meta.url), 'utf8');
  runInNewContext(source, {
    version: 'test', assets: {}, URL, MessageChannel, setTimeout, clearTimeout,
    self: {
      registration: { scope, showNotification },
      clients: { matchAll, openWindow },
      addEventListener: (type: string, handler: (event: unknown) => void) => handlers.set(type, handler),
    },
  });
  const waitUntil = vi.fn<(done: Promise<unknown>) => void>();
  const fire = async (type: string, event: object) => {
    waitUntil.mockClear();
    handlers.get(type)?.({ ...event, waitUntil });
    await Promise.all(waitUntil.mock.calls.map(([done]) => done));
  };
  await fire('push', { data: { json: () => ({ room: 'ABCD23', title: 'Ваш ход!', expires: 0 }) } });
  expect(showNotification).not.toHaveBeenCalled();
  await fire('push', { data: { json: () => ({ room: 'ABCD23', title: 'Ваш ход!', expires: Date.now() + 5000 }) } });
  expect(showNotification).toHaveBeenCalledWith('Ваш ход!', expect.objectContaining({ tag: 'fiefdom-room:ABCD23' }));

  const close = vi.fn();
  await fire('notificationclick', { notification: { tag: 'fiefdom-room:ABCD23', data: { room: 'ABCD23' }, close } });
  expect(openWindow).toHaveBeenCalledWith(scope + '?resumeRoom=ABCD23');
  await fire('notificationclick', { notification: { tag: 'fiefdom-room:ABCD23', data: { room: 'https://elsewhere.test' }, close } });
  expect(openWindow).toHaveBeenCalledTimes(1);

  const focus = vi.fn(async () => {});
  const postMessage = vi.fn((_message: unknown, [port]: MessagePort[]) => {
    port.postMessage(true);
    port.close();
  });
  matchAll.mockResolvedValue([{ url: scope, focus, postMessage }]);
  await fire('notificationclick', { notification: { tag: 'fiefdom-room:ABCD23', data: { room: 'ABCD23' }, close } });
  expect(focus).toHaveBeenCalledOnce();
  expect(postMessage.mock.calls[0][0]).toMatchObject({ type: 'fiefdom:open-room', room: 'ABCD23' });
  expect(postMessage.mock.calls[0][1]).toHaveLength(1);
  expect(openWindow).toHaveBeenCalledTimes(1);

  postMessage.mockImplementationOnce((_message, [port]) => {
    port.postMessage(false);
    port.close();
  });
  await fire('notificationclick', { notification: { tag: 'fiefdom-room:ABCD23', data: { room: 'ABCD23' }, close } });
  expect(openWindow).toHaveBeenCalledTimes(2);
});
