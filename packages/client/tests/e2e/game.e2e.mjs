/** Браузерные игровые сценарии используют обычные кнопки, сокеты и HUD на двух viewport. */
import { expect, test } from '@playwright/test';

// Canvas не содержит DOM-локаторов для клеток и фигур. Эти два действия идут
// через те же методы выбора, которые Three.js вызывает при попадании указателя.
const storeModule = '/src/state/useGameStore.ts';

async function observe(page) {
  return page.evaluate(async path => {
    const { useGameStore } = await import(path);
    const s = useGameStore.getState();
    return {
      playerId: s.playerId,
      players: s.players.map(({ name, score, meepleCount, pointsByCategory }) => ({ name, score, meepleCount, pointsByCategory })),
      active: s.players[s.currentTurn]?.id,
      board: [...s.board.keys()].sort(),
      phase: s.phase,
      drawn: s.drawnTile?.id,
      previews: s.moveSnapshot !== null,
      ghosts: s.ghostMeeples.length,
      animations: s.completionAnimations.length,
      clock: s.clockSnapshot?.activePlayerId,
      reconnecting: s.isReconnecting || s.isReconnectingToRoom,
      deck: s.deck.length,
      availableMeeples: [...s.board.values()].filter(tile => tile.meeple && !tile.meeple.isTemporary).length,
    };
  }, storeModule);
}

async function choose(page, x, y, feature = null) {
  await page.evaluate(async ({ path, x, y }) => {
    const { useGameStore } = await import(path);
    useGameStore.getState().startPreview(x, y);
  }, { path: storeModule, x, y });
  const button = page.getByRole('button', { name: 'Разместить', exact: true });
  await expect(button).toBeEnabled();
  await button.click();
  if (feature) {
    await page.evaluate(async ({ path, feature }) => {
      const { useGameStore } = await import(path);
      useGameStore.getState().selectMeepleSpot(feature, 50, 50);
    }, { path: storeModule, feature });
  }
}

async function confirm(page, hasMeeple) {
  await page.getByRole('button', { name: hasMeeple ? 'Поставить' : 'Без мипла', exact: true }).click();
}

async function startLocal(page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Локальная игра', exact: true }).click();
  // Подменяем только раздачу тестовой партии до запуска штатного игрового цикла.
  await page.evaluate(async path => {
    const { useGameStore } = await import(path);
    const initGame = useGameStore.getState().initGame;
    useGameStore.setState({
      initGame: (...args) => {
        initGame(...args);
        const deck = useGameStore.getState().deck;
        const chosen = [deck.find(tile => tile.id === 'tile_FFFF-M'), ...deck.filter(tile => tile.id === 'tile_FFRF-M')];
        useGameStore.setState({ deck: chosen, deckCount: chosen.length });
      },
    });
  }, storeModule);
  await page.getByRole('button', { name: 'Начать игру', exact: true }).click();
  await expect(page.getByText('Выберите место')).toBeVisible();
}

test('локальная партия: поворот, мипл, завершение дороги и финальная оценка монастыря', async ({ page }) => {
  await startLocal(page);
  await page.evaluate(async path => {
    const { useGameStore } = await import(path);
    // На стороне поля стартового тайла у колпачка есть несколько допустимых поворотов.
    useGameStore.getState().startPreview(0, 1);
  }, storeModule);
  const rotate = page.getByRole('button', { name: 'Повернуть тайл' });
  await expect(rotate).toBeEnabled();
  const previousRotation = await page.evaluate(async path => (await import(path)).useGameStore.getState().previewTile.rotation, storeModule);
  await rotate.click();
  const rotation = await page.evaluate(async path => (await import(path)).useGameStore.getState().previewTile.rotation, storeModule);
  expect(rotation).not.toBe(previousRotation);
  await page.getByRole('button', { name: 'Отмена', exact: true }).click();

  await choose(page, 1, 0, 'road_s');
  await confirm(page, true);
  await expect.poll(() => observe(page)).toMatchObject({ phase: 'placeTile', availableMeeples: 1, drawn: 'tile_FFRF-M' });
  const before = await observe(page);
  expect(before.players[0].meepleCount).toBe(7);
  await choose(page, -1, 0);
  await confirm(page, false);
  await expect.poll(() => observe(page)).toMatchObject({
    players: [{ score: 3, meepleCount: 8 }, { score: 0, meepleCount: 8 }], ghosts: 1, availableMeeples: 0,
  });
  await expect.poll(() => observe(page)).toMatchObject({ phase: 'placeTile', drawn: 'tile_FFFF-M', ghosts: 0 });
  await choose(page, 2, 0, 'monastery');
  await confirm(page, true);
  await expect.poll(() => observe(page)).toMatchObject({
    phase: 'gameOver', ghosts: 0, availableMeeples: 0,
    players: [{ score: 5, meepleCount: 8, pointsByCategory: { road: 3, monastery: 2 } }, { score: 0 }],
  });
  await expect(page.getByText('Итоги партии', { exact: true }).first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('сетевая партия: отдельные контексты, приватная рука и переподключение до и после принятия', async ({ page, browser, viewport, isMobile, hasTouch }) => {
  const peer = await browser.newContext({ viewport, isMobile, hasTouch });
  try {
    const guest = await peer.newPage();
    await Promise.all([page.goto('/'), guest.goto('/')]);
    await page.getByRole('button', { name: 'Сетевая игра', exact: true }).click();
    await page.getByRole('button', { name: 'Создать комнату', exact: true }).click();
    await page.getByRole('button', { name: 'Создать', exact: true }).click();
    await expect(page.locator('[data-screen=waiting]')).toBeVisible();
    await guest.getByRole('button', { name: 'Сетевая игра', exact: true }).click();
    await guest.locator('li button:enabled').first().click();
    await guest.getByRole('button', { name: 'Готов', exact: true }).click();
    await page.getByRole('button', { name: 'Готов', exact: true }).click();
    await page.getByRole('button', { name: 'Начать игру', exact: true }).click();
    await expect.poll(() => observe(page)).toMatchObject({ phase: 'placeTile', drawn: 'tile_FFRF-M', deck: 0 });
    const first = await observe(page);
    await expect.poll(() => observe(guest)).toMatchObject({ active: first.playerId, board: ['0,0'], drawn: undefined, deck: 0 });

    await choose(page, 1, 0, 'road_s');
    await page.reload();
    await page.getByRole('button', { name: /Продолжить/ }).click();
    await expect.poll(() => observe(page)).toMatchObject({ phase: 'placeTile', board: ['0,0'], ghosts: 0, previews: false });
    await choose(page, 1, 0, 'road_s');
    await confirm(page, true);
    await expect.poll(() => observe(guest)).toMatchObject({ phase: 'placeTile', drawn: 'tile_FFRF-M', board: ['0,0', '1,0'] });
    const second = await observe(guest);
    expect(second.active).toBe(second.playerId);
    expect(second.players[0].meepleCount).toBe(7);
    expect((await observe(page)).drawn).toBeUndefined();

    await choose(guest, -1, 0);
    await confirm(guest, false);
    await expect.poll(() => observe(page)).toMatchObject({
      board: ['-1,0', '0,0', '1,0'], clock: null, ghosts: 1, availableMeeples: 0,
      players: [{ score: 3, meepleCount: 8 }, { score: 0, meepleCount: 8 }],
    });
    await page.reload();
    await page.getByRole('button', { name: /Продолжить/ }).click();
    await expect.poll(() => observe(page)).toMatchObject({
      board: ['-1,0', '0,0', '1,0'], ghosts: 0, animations: 0, availableMeeples: 0, reconnecting: false,
      players: [{ score: 3, meepleCount: 8 }, { score: 0, meepleCount: 8 }],
    });
    await expect.poll(() => observe(page)).toMatchObject({ phase: 'placeTile', drawn: 'tile_FFFF-M' });
    await choose(page, 2, 0, 'monastery');
    await confirm(page, true);
    for (const client of [page, guest]) {
      await expect.poll(() => observe(client)).toMatchObject({
        phase: 'gameOver', ghosts: 0, availableMeeples: 0, drawn: undefined,
        players: [{ score: 5, meepleCount: 8, pointsByCategory: { road: 3, monastery: 2 } }, { score: 0 }],
      });
    }
  } finally {
    await peer.close();
  }
});
test('один тайл завершает город и два монастыря, их анимации перекрываются', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Локальная игра', exact: true }).click();
  await page.evaluate(async path => {
    const { useGameStore } = await import(path);
    const { prepareTripleCompletion } = await import('/tests/e2e/fixtures.ts');
    const initGame = useGameStore.getState().initGame;
    useGameStore.setState({ initGame: (...args) => { initGame(...args); prepareTripleCompletion(); } });
  }, storeModule);
  await page.getByRole('button', { name: 'Начать игру', exact: true }).click();
  await expect(page.getByText('Выберите место')).toBeVisible();

  // При программном рендере браузер может обработать несколько таймеров
  // между опросами Playwright. Фиксируем короткую фазу по её переходу в store.
  await page.evaluate(async path => {
    const { useGameStore } = await import(path);
    window.regionsPlayedTogether = null;
    const unsubscribe = useGameStore.subscribe(state => {
      if (state.completionAnimations.length !== 3) return;
      window.regionsPlayedTogether = {
        phase: state.phase,
        animations: state.completionAnimations.map(({ region }) => region.type).sort(),
        ghosts: state.ghostMeeples.length,
        players: state.players.map(({ score, meepleCount }) => ({ score, meepleCount })),
      };
      unsubscribe();
    });
  }, storeModule);
  await choose(page, 1, 1);
  await confirm(page, false);
  await expect.poll(() => page.evaluate(() => window.regionsPlayedTogether)).toEqual({
    phase: 'endTurn', animations: ['city', 'monastery', 'monastery'], ghosts: 3,
    players: [{ score: 13, meepleCount: 8 }, { score: 9, meepleCount: 8 }],
  });
  await expect.poll(() => observe(page)).toMatchObject({
    phase: 'gameOver', ghosts: 0, players: [
      { pointsByCategory: { city: 4, monastery: 9 } },
      { pointsByCategory: { monastery: 9 } },
    ],
  });
});
