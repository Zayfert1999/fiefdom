/** Проверяет запрос уведомлений при входе в сетевое лобби и сохранение отказа. */
import { expect, test } from '@playwright/test';

for (const outcome of ['granted', 'denied', 'default', 'disabled', 'unavailable']) {
  test(`уведомления при входе в сетевое лобби: ${outcome}`, async ({ page }) => {
    await page.addInitScript(choice => {
      if (choice === 'disabled') {
        localStorage.setItem('fiefdom.push.v1', JSON.stringify({
          state: { enabled: false },
          version: 0,
        }));
      }
      let permission = 'default';
      window.pushRequests = 0;
      window.pushSubscriptions = 0;
      Object.defineProperty(Notification, 'permission', { get: () => permission });
      Notification.requestPermission = () => {
        if (!navigator.userActivation.isActive) throw new Error('Запрос вне действия пользователя');
        window.pushRequests++;
        return new Promise(resolve => {
          window.respondToPushRequest = () => {
            permission = choice;
            resolve(permission);
          };
        });
      };
      let subscription = null;
      Object.defineProperty(navigator.serviceWorker, 'ready', {
        value: Promise.resolve({
          pushManager: {
            getSubscription: async () => subscription,
            subscribe: async () => {
              window.pushSubscriptions++;
              subscription = { toJSON: () => ({}) };
              return subscription;
            },
          },
        }),
      });
    }, outcome);

    const network = page.getByRole('button', { name: 'Сетевая игра' });
    const createRoom = page.getByRole('button', { name: 'Создать комнату' });
    const requests = () => page.evaluate(() => window.pushRequests);
    async function openMenu() {
      await page.goto('/');
      await expect(network).toBeEnabled();
      await page.evaluate(async available => {
        const { refreshPushConfig, usePushAvailability } = await import('/src/pwa/pushSettings.ts');
        await refreshPushConfig();
        usePushAvailability.setState({ key: available ? 'test-key' : null });
      }, outcome !== 'unavailable');
    }

    await openMenu();
    await expect(page.getByRole('button', { name: 'Разрешить уведомления' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Без уведомлений' })).toHaveCount(0);
    expect(await requests()).toBe(0);
    await network.click();
    await expect(createRoom).toBeVisible();
    const shouldAsk = outcome !== 'disabled' && outcome !== 'unavailable';
    expect(await requests()).toBe(shouldAsk ? 1 : 0);
    if (shouldAsk) await page.evaluate(() => window.respondToPushRequest());

    if (outcome === 'granted') {
      await expect.poll(() => page.evaluate(() => window.pushSubscriptions)).toBe(1);
    } else if (outcome === 'denied' || outcome === 'default') {
      await expect.poll(() => page.evaluate(() =>
        JSON.parse(localStorage.getItem('fiefdom.push.v1') ?? 'null')?.state.enabled,
      )).toBe(false);
      await openMenu();
      await page.getByRole('button', { name: 'Настройки' }).click();
      await expect(page.getByRole('checkbox', { name: 'Системные уведомления' })).not.toBeChecked();
      await page.getByRole('dialog', { name: 'Настройки' }).getByRole('button', { name: 'Закрыть' }).click();
      await network.click();
      await expect(createRoom).toBeVisible();
      expect(await requests()).toBe(0);
    }
  });
}
