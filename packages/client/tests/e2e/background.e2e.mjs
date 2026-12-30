/** Возврат фонового клиента в существующую комнату после потери транспорта. */
import { expect, test } from '@playwright/test';

async function suspendConnection(page) {
  await page.evaluate(async () => {
    const { getSocket } = await import('/src/network/socket.ts');
    const socket = getSocket();
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    // ACK на том же транспорте подтверждает, что сервер получил отметку до отключения.
    await socket.timeout(3000).emitWithAck('net:protocol');
    socket.disconnect();
  });
}

async function returnToPage(page) {
  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'hidden');
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

test('фоновое лобби восстанавливается после отключения сокета', async ({ page }) => {
  await page.goto('/');
  const button = name => page.getByRole('button', { name, exact: true });
  await button('Сетевая игра').click();
  await button('Создать комнату').click();
  await button('Создать').click();
  await expect(page.locator('[data-screen=waiting]')).toBeVisible();

  const state = () => page.evaluate(async () => {
    const { useGameStore } = await import('/src/state/useGameStore.ts');
    const { roomId, playerId, isConnected, isReconnectingToRoom } = useGameStore.getState();
    return { roomId, playerId, isConnected, isReconnectingToRoom };
  });
  const session = await state();
  expect(session.roomId).toBeTruthy();
  await suspendConnection(page);
  await expect.poll(async () => (await state()).isConnected).toBe(false);

  await returnToPage(page);
  await expect.poll(state).toEqual({ ...session, isConnected: true, isReconnectingToRoom: false });
  await expect(page.locator('[data-screen=waiting]')).toBeVisible();

  await page.goto('/?resumeRoom=' + session.roomId);
  await expect(page.locator('[data-screen=waiting]')).toBeVisible();
  await expect.poll(state).toEqual({ ...session, isConnected: true, isReconnectingToRoom: false });
  await expect(page).not.toHaveURL(/resumeRoom=/);
});

test('фоновая партия восстанавливает руку и серверные часы', async ({ page, browser, viewport, isMobile, hasTouch }) => {
  const peer = await browser.newContext({ viewport, isMobile, hasTouch, locale: 'ru-RU' });
  const button = (client, name) => client.getByRole('button', { name, exact: true });
  try {
    const guest = await peer.newPage();
    await Promise.all([page.goto('/'), guest.goto('/')]);
    await button(page, 'Сетевая игра').click();
    await button(page, 'Создать комнату').click();
    await button(page, 'Создать').click();
    await expect(page.locator('[data-screen=waiting]')).toBeVisible();
    await button(guest, 'Сетевая игра').click();
    await guest.locator('li button:enabled').first().click();
    await button(guest, 'Готов').click();
    await button(page, 'Готов').click();
    await button(page, 'Начать игру').click();

    const read = client => client.evaluate(async () => {
      const { useGameStore } = await import('/src/state/useGameStore.ts');
      const { phase, roomId, playerId, drawnTile, serverVersion, clockSnapshot, isConnected, isReconnectingToRoom } = useGameStore.getState();
      return {
        phase, roomId, playerId, tile: drawnTile?.id, turnId: serverVersion?.turnId, running: clockSnapshot?.activePlayerId,
        bank: clockSnapshot?.banksMs[playerId ?? ''], isConnected, isReconnectingToRoom,
      };
    });
    await expect.poll(() => read(page)).toMatchObject({ phase: 'placeTile', tile: 'tile_FFRF-M' });
    const original = await read(page);
    await suspendConnection(page);
    await expect.poll(() => read(page)).toMatchObject({ isConnected: false });
    await expect.poll(async () => (await read(guest)).running).toBe(original.playerId);
    await expect.poll(async () => (await read(guest)).turnId).toBe(original.turnId);

    await returnToPage(page);
    await expect.poll(() => read(page)).toMatchObject({
      phase: original.phase, roomId: original.roomId, playerId: original.playerId, tile: original.tile,
      turnId: original.turnId, running: original.playerId, isConnected: true, isReconnectingToRoom: false,
    });
    const restored = await read(page);
    expect(restored.bank).toBeGreaterThan(0);
    expect(restored.bank).toBeLessThanOrEqual(original.bank);
  } finally {
    await peer.close();
  }
});

test('потерянный ACK восстановления не удаляет сессию и позволяет повторить возврат', async ({ page }) => {
  await page.goto('/');
  const button = name => page.getByRole('button', { name, exact: true });
  await button('Сетевая игра').click();
  await button('Создать комнату').click();
  await button('Создать').click();
  await expect(page.locator('[data-screen=waiting]')).toBeVisible();
  await page.reload();
  const resume = page.getByRole('button', { name: /^Продолжить/ });
  await expect(resume).toBeVisible();

  await page.evaluate(async () => {
    const { getSocket } = await import('/src/network/socket.ts');
    const socket = getSocket();
    const emit = socket.emitWithAck;
    window.initialToken = localStorage.getItem('Fiefdom_session_token');
    socket.emitWithAck = async function (...args) {
      const result = await emit.apply(this, args);
      if (args[0] === 'lobby:reconnect' && result.ok) {
        socket.emitWithAck = emit;
        window.issuedToken = result.snapshot.yourSessionToken;
        throw new Error('В тесте потерян ACK восстановления');
      }
      return result;
    };
  });

  await resume.click();
  const error = page.getByRole('dialog', { name: 'Ошибка восстановления' });
  await expect(error).toBeVisible();
  await expect(error.getByRole('button', { name: 'Повторить' })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('Fiefdom_session_token') === window.initialToken)).toBe(true);
  await error.getByRole('button', { name: 'Повторить' }).click();
  await expect(page.locator('[data-screen=waiting]')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('Fiefdom_session_token') === window.issuedToken)).toBe(true);

  // Повтор на том же сокете не ротирует токен ещё раз.
  expect(await page.evaluate(async () => {
    const { getSocket } = await import('/src/network/socket.ts');
    const { useGameStore } = await import('/src/state/useGameStore.ts');
    const { roomId, playerId, sessionToken } = useGameStore.getState();
    const result = await getSocket().timeout(3000).emitWithAck('lobby:reconnect', { roomId, playerId, sessionToken });
    return result.ok && result.snapshot.yourSessionToken === sessionToken;
  })).toBe(true);
  await button('Покинуть комнату').click();
  await button('Выйти').click();
  await expect(button('Локальная игра')).toBeVisible();
  await expect(resume).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('Fiefdom_session_token'))).toBeNull();
});
