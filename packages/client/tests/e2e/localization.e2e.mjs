/** Локализация в настоящих локальных и сетевых партиях на десктопе и телефоне. */
import { expect, test } from '@playwright/test';

const storePath = '/src/state/useGameStore.ts';
const socketPath = '/src/network/socket.ts';
const boardCanvas = page => page.locator('.board-3d canvas');
const chooseLanguage = (page, language) => page.getByRole('combobox').selectOption(language);

async function fitsViewport(locator) {
  await expect(locator).toBeVisible();
  await expect.poll(() => locator.evaluate(element => {
    const bounds = element.getBoundingClientRect();
    return bounds.left >= -1 && bounds.right <= innerWidth + 1
      && element.scrollWidth <= element.clientWidth + 1;
  })).toBe(true);
}

test('локализация при загрузке, в настройках, партии и итогах', async ({ page }, testInfo) => {
  if (testInfo.project.name === 'mobile') await page.setViewportSize({ width: 320, height: 640 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'languages', { value: ['fr-FR', 'de-DE'] });
  });
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.getByRole('button', { name: 'How to play' }).click();
  await expect(page.getByText('Preview the tile.')).toBeVisible();
  await fitsViewport(page.getByRole('dialog'));
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Install app', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Install app' })).toBeVisible();
  await page.getByRole('button', { name: 'Desktop', exact: true }).click();
  await expect(page.getByText('Open the game in Chrome or Edge.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).click();

  await page.getByRole('button', { name: 'Local game' }).click();
  await page.getByRole('button', { name: 'Abbots and Gardens' }).click();
  await expect(page.getByText(/^Each player receives one abbot/)).toBeVisible();
  await page.getByRole('button', { name: 'Start game' }).click();
  await expect(page.getByText('Choose a space')).toBeVisible();
  await expect(boardCanvas(page)).toBeVisible();
  const canvas = await boardCanvas(page).elementHandle();
  await page.evaluate(async path => {
    const { useGameStore } = await import(path);
    useGameStore.getState().autoSaveLocalGame();
    const { board, drawnTile, players } = useGameStore.getState();
    window.localizationGame = { board, drawnTile, players };
  }, storePath);

  await page.getByRole('button', { name: 'Game menu' }).click();
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByRole('combobox', { name: 'Language' })).toHaveValue('auto');
  await expect(page.getByRole('option', { name: 'English' })).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('option', { name: 'Русский' })).toHaveAttribute('lang', 'ru');
  await chooseLanguage(page, 'ru');
  await expect(page.getByRole('dialog', { name: 'Настройки' })).toBeVisible();
  await fitsViewport(page.getByRole('dialog', { name: 'Настройки' }));
  await page.getByRole('dialog', { name: 'Настройки' }).getByRole('button', { name: 'Закрыть' }).click();
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click();
  await expect(page.getByText('Выберите место')).toBeVisible();
  await fitsViewport(page.getByRole('region', { name: 'Действия хода' }));
  expect(await canvas.evaluate(element => element === document.querySelector('.board-3d canvas'))).toBe(true);
  expect(await page.evaluate(async path => {
    const { useGameStore } = await import(path);
    const state = useGameStore.getState();
    return Object.entries(window.localizationGame).every(([key, value]) => state[key] === value);
  }, storePath)).toBe(true);

  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  await page.getByRole('button', { name: /^Продолжить/ }).click();
  await expect(page.getByText('Выберите место')).toBeVisible();
  await expect(page.getByRole('button', { name: /Статистика · Player ·/ })).toBeVisible();

  await page.getByRole('button', { name: 'Меню партии' }).click();
  await page.getByRole('button', { name: 'Настройки' }).click();
  await chooseLanguage(page, 'auto');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  // Состояние итогов готовит движок. Здесь проверяем его представление на другом языке.
  await page.evaluate(async path => {
    const { useGameStore } = await import(path);
    useGameStore.setState({ phase: 'gameOver', gameEndTime: Date.now() });
  }, storePath);
  await expect(page.getByRole('heading', { name: 'Game results' })).toBeVisible();
  await fitsViewport(page.getByRole('table', { name: 'Score by category' }));
});

test('локализация сетевых сообщений при общей партии с разными языками', async ({ page, browser, viewport, isMobile, hasTouch }) => {
  const guestContext = await browser.newContext({ viewport, isMobile, hasTouch, locale: 'en-GB' });
  try {
    const guest = await guestContext.newPage();
    await Promise.all([page.goto('/'), guest.goto('/')]);
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
    await expect(guest.locator('html')).toHaveAttribute('lang', 'en');
    await page.getByRole('button', { name: 'Сетевая игра' }).click();
    await page.getByRole('button', { name: 'Создать комнату' }).click();
    await page.getByRole('button', { name: 'Создать', exact: true }).click();
    await expect(page.locator('[data-screen=waiting]')).toBeVisible();
    const code = await page.evaluate(async path => (await import(path)).useGameStore.getState().roomId, storePath);
    await guest.getByRole('button', { name: 'Online game' }).click();
    await guest.getByRole('textbox', { name: 'Room code' }).fill('000000');
    await guest.getByRole('button', { name: 'Join', exact: true }).click();
    await expect(guest.getByText('Room not found', { exact: true })).toBeVisible();
    await guest.getByRole('textbox', { name: 'Room code' }).fill(code);
    await guest.getByRole('button', { name: 'Join', exact: true }).click();
    await expect(guest.locator('[data-screen=waiting]')).toBeVisible();
    await expect(page.getByText('Player присоединился')).toBeVisible();
    await guest.getByRole('button', { name: 'Ready', exact: true }).click();
    await page.getByRole('button', { name: 'Готов', exact: true }).click();
    await page.getByRole('button', { name: 'Начать игру' }).click();
    await expect(page.getByText('Игра началась!')).toBeVisible();
    await expect(guest.getByText('Game started!')).toBeVisible();
    const socketState = target => target.evaluate(async ({ socketPath, storePath }) => {
      const { getSocket } = await import(socketPath);
      const { useGameStore } = await import(storePath);
      const { id, connected } = getSocket();
      const { roomId, serverVersion } = useGameStore.getState();
      return { id, connected, roomId, version: serverVersion };
    }, { socketPath, storePath });
    const before = await socketState(guest);
    await guest.getByRole('button', { name: 'Game menu' }).click();
    await guest.getByRole('button', { name: 'Settings' }).click();
    await chooseLanguage(guest, 'ru');
    await expect(guest.getByRole('dialog', { name: 'Настройки' })).toBeVisible();
    expect(await socketState(guest)).toEqual(before);
  } finally {
    await guestContext.close();
  }
});
