/** Браузерные игровые сценарии проверяют команды, сетевую синхронизацию и миниатюры HUD на двух viewport. */
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

// Canvas не содержит DOM-локаторов для клеток и фигур. Эти два действия идут
// через те же методы выбора, которые Three.js вызывает при попадании указателя.
const storeModule = '/src/state/useGameStore.ts';
const socketModule = '/src/network/socket.ts';
const hudPlayer = (page, index) => page.getByRole('button', { name: /^Статистика ·/ }).nth(index);
const reportsKey = 'fiefdom.diagnostics.v1';
const recoveryHistory = page => page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? '{}').report, reportsKey);
const recovered = async page => (await recoveryHistory(page))?.recovery?.filter(({ event }) => event === 'board-recovered').length ?? 0;

async function trackWebGL(page, breakFirstThumbnail = false) {
  await page.addInitScript(breakFirstThumbnail => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    const rejected = new WeakSet();
    const announced = new WeakSet();
    const liveThumbnails = new Set();
    window.testGL = { board: null, thumbnail: null, blockBoard: false, blockNextBoards: 0, peakThumbnails: 0 };
    HTMLCanvasElement.prototype.getContext = function (type, options) {
      if (type !== 'webgl2') return getContext.call(this, type, options);
      const key = this.isConnected ? 'board' : 'thumbnail';
      if (key === 'board' && window.testGL.blockNextBoards > 0 && !rejected.has(this)) {
        window.testGL.blockNextBoards--;
        rejected.add(this);
      }
      if (rejected.has(this) || (key === 'board' && window.testGL.blockBoard)) {
        if (!announced.has(this)) {
          announced.add(this);
          this.dispatchEvent(new WebGLContextEvent('webglcontextcreationerror', { statusMessage: 'Тестовый отказ WebGL' }));
        }
        return null;
      }
      const gl = getContext.call(this, type, options);
      if (gl) {
        if (key === 'board' && window.testGL.board !== gl) {
          const bind = gl.bindFramebuffer.bind(gl);
          const storage = gl.renderbufferStorage.bind(gl);
          const remove = gl.deleteFramebuffer.bind(gl);
          let drawBuffer = null;
          gl.allocatedShadowMaps = 0;
          gl.shadowMaps = new Set();
          gl.bindFramebuffer = (target, buffer) => {
            if (target !== gl.READ_FRAMEBUFFER) drawBuffer = buffer;
            bind(target, buffer);
          };
          gl.renderbufferStorage = (target, format, width, height) => {
            // Учитываем только framebuffer карты теней, а не цели чтения и пробные буферы WebGL.
            if (drawBuffer && width === height && (width === 1024 || width === 2048) && !gl.shadowMaps.has(drawBuffer)) {
              gl.allocatedShadowMaps++;
              gl.shadowMaps.add(drawBuffer);
            }
            storage(target, format, width, height);
          };
          gl.deleteFramebuffer = buffer => {
            gl.shadowMaps.delete(buffer);
            remove(buffer);
          };
        }
        window.testGL[key] = gl;
        if (key === 'thumbnail') {
          for (const context of liveThumbnails) if (context.isContextLost()) liveThumbnails.delete(context);
          liveThumbnails.add(gl);
          window.testGL.peakThumbnails = Math.max(window.testGL.peakThumbnails, liveThumbnails.size);
          if (breakFirstThumbnail && gl.getExtension('WEBGL_lose_context')) {
            breakFirstThumbnail = false;
            window.testGL.failedThumbnail = gl;
            const readAttributes = gl.getContextAttributes;
            gl.getContextAttributes = function () {
              gl.getContextAttributes = readAttributes;
              throw new Error('Тестовый сбой после выделения WebGL-контекста миниатюр');
            };
          }
        }
      }
      return gl;
    };
  }, breakFirstThumbnail);
}

async function loseBoard(page, alsoThumbnail = false) {
  return page.evaluate(async alsoThumbnail => {
    const { board, thumbnail } = window.testGL;
    const extension = board?.getExtension('WEBGL_lose_context');
    if (!extension) return false;
    const lost = new Promise(resolve => board.canvas.addEventListener('webglcontextlost', resolve, { once: true }));
    extension.loseContext();
    if (alsoThumbnail) thumbnail?.getExtension('WEBGL_lose_context')?.loseContext();
    await lost;
    await new Promise(resolve => setTimeout(resolve, 50));
    extension.restoreContext();
    return true;
  }, alsoThumbnail);
}

async function observe(page) {
  return page.evaluate(async path => {
    const { useGameStore } = await import(path);
    const s = useGameStore.getState();
    return {
      playerId: s.playerId,
      players: s.players.map(({ name, color, score, meepleCount, pointsByCategory }) => ({ name, color, score, meepleCount, pointsByCategory })),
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

async function expectFinalScoreOnBoard(page) {
  const points = page.locator('.board3d-points');
  await expect(points).toHaveText('+2');
  await expect(points).toBeVisible();
  await expect(hudPlayer(page, 0).getByText('5', { exact: true })).toBeVisible();
  await expect(page.getByText('Итоги партии', { exact: true })).toHaveCount(0);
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

test('миниатюры руки и колоды повторно используют PNG при отмене и изменении остатка', async ({ page }) => {
  await trackWebGL(page, true);
  await startLocal(page);
  const hand = page.locator('[data-thumbnail=instance] img');
  await expect(hand).toHaveAttribute('src', /^blob:/);
  expect(await page.evaluate(() => window.testGL.failedThumbnail?.isContextLost() ?? true)).toBe(true);
  const originalHand = await hand.getAttribute('src');
  await page.evaluate(async path => (await import(path)).useGameStore.getState().startPreview(0, 1), storeModule);
  await expect(hand).toHaveCount(0);
  await page.getByRole('button', { name: 'Повернуть тайл' }).click();
  await page.getByRole('button', { name: 'Отмена', exact: true }).click();
  await expect(hand).toHaveAttribute('src', originalHand);

  const open = page.getByRole('button', { name: /^Колода/ });
  const deck = page.getByRole('dialog', { name: 'Колода' });
  const images = deck.locator('[data-thumbnail=template] img');
  const count = await page.evaluate(async path => (await import(path)).useGameStore.getState().content.tiles.length, storeModule);
  const getImages = () => images.evaluateAll(nodes => Object.fromEntries(
    nodes.map(img => [img.parentElement.dataset.tileId, img.src]),
  ));
  await open.click();
  await expect(images).toHaveCount(count);
  const catalog = await getImages();
  await page.keyboard.press('Escape');
  await expect(deck).toHaveCount(0);
  await open.click();
  await expect(images).toHaveCount(count);
  expect(await getImages()).toEqual(catalog);
  await page.keyboard.press('Escape');

  await choose(page, 1, 0);
  await expect(hand).toHaveCount(0);
  await page.getByRole('button', { name: 'К тайлу', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Разместить', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Отмена', exact: true }).click();
  await expect(hand).toHaveAttribute('src', originalHand);
  await choose(page, 1, 0);
  await confirm(page, false);
  await expect(hand).toHaveAttribute('src', /^blob:/);
  await expect(hand).not.toHaveAttribute('src', originalHand);
  await open.click();
  await expect(deck.getByText('Осталось тайлов · 1 / 72')).toBeVisible();
  await expect(images).toHaveCount(count);
  expect(await getImages()).toEqual(catalog);
  expect(await page.evaluate(() => window.testGL.peakThumbnails)).toBe(1);
});

test('восстановление WebGL сохраняет PNG и партию и позволяет выгрузить отчёт', async ({ page }) => {
  await trackWebGL(page);
  await startLocal(page);
  const hand = page.locator('[data-thumbnail=instance] img');
  await expect(hand).toHaveAttribute('src', /^blob:/);
  const open = page.getByRole('button', { name: /^Колода/ });
  const images = page.getByRole('dialog', { name: 'Колода' }).locator('[data-thumbnail=template] img');
  await open.click();
  const count = await page.evaluate(async path => (await import(path)).useGameStore.getState().content.tiles.length, storeModule);
  await expect(images).toHaveCount(count);
  const catalogImages = () => images.evaluateAll(nodes => Object.fromEntries(
    nodes.map(img => [img.parentElement.dataset.tileId, img.src]),
  ));
  const catalogPng = await catalogImages();
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => Boolean(window.testGL.board && window.testGL.thumbnail))).toBe(true);
  const supported = await page.evaluate(() => {
    const { board, thumbnail } = window.testGL;
    if (!board?.getExtension('WEBGL_lose_context') || !thumbnail?.getExtension('WEBGL_lose_context')) return false;
    // Потеря контекста синхронно с readback новой миниатюры руки.
    const fenceSync = thumbnail.fenceSync;
    thumbnail.fenceSync = function (...args) {
      const fence = fenceSync.apply(this, args);
      this.fenceSync = fenceSync;
      this.getExtension('WEBGL_lose_context').loseContext();
      return fence;
    };
    return true;
  });
  test.skip(!supported, 'Браузер не предоставляет WEBGL_lose_context для обоих контекстов');
  await choose(page, 1, 0);
  await confirm(page, false);
  await expect.poll(() => page.evaluate(() => {
    const diagnostics = JSON.parse(localStorage.getItem('fiefdom.diagnostics.v1') ?? '{}');
    return diagnostics.history?.some(({ event }) => event === 'thumbnail-context-lost');
  })).toBe(true);
  await expect(hand).toHaveAttribute('src', /^blob:/);
  const png = await hand.getAttribute('src');
  await open.click();
  await expect(images).toHaveCount(count);
  expect(await catalogImages()).toEqual(catalogPng);
  await page.keyboard.press('Escape');
  const before = await observe(page);

  await loseBoard(page, true);
  await expect.poll(async () => (await recoveryHistory(page))?.recovery?.map(({ event }) => event))
    .toContain('board-recovered');
  await expect(hand).toHaveAttribute('src', png);
  expect(await observe(page)).toEqual(before);
  await expect(page.getByRole('heading', { name: 'Что-то пошло не так' })).toHaveCount(0);

  await page.evaluate(() => {
    window.testGL.blockBoard = true;
    window.testGL.board.getExtension('WEBGL_lose_context').loseContext();
  });
  const tryAgain = page.getByRole('button', { name: 'Попробовать снова' });
  await expect(tryAgain).toBeVisible({ timeout: 25_000 });
  const panel = page.getByRole('alert').filter({ has: tryAgain });
  await expect.poll(() => panel.evaluate(element => {
    const panel = element.getBoundingClientRect();
    const board = element.closest('.board-3d').getBoundingClientRect();
    return Math.abs(panel.left + panel.right - board.left - board.right) < 2 &&
      [...document.querySelectorAll('[data-camera-occluder], [data-camera-occluder-child] > :first-child')]
      .every(overlay => {
        const hud = overlay.getBoundingClientRect();
        return panel.right <= hud.left || panel.left >= hud.right || panel.bottom <= hud.top || panel.top >= hud.bottom;
      });
  })).toBe(true);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Скачать отчёт об ошибке' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^fiefdom-error-\d{8}-\d{6}\.json$/);
  expect(JSON.parse(await readFile(await file.path(), 'utf8'))).toMatchObject({
    commit: expect.stringMatching(/^[a-f0-9]{40}$/),
    origin: { event: 'board-context-lost', error: { stack: expect.any(String) } },
    context: { board: { lost: true }, game: { tiles: 2, phase: 'placeTile' } },
    recovery: expect.arrayContaining([expect.objectContaining({ event: 'board-recovery-exhausted' })]),
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.evaluate(() => { window.testGL.blockBoard = false; });
  await tryAgain.click();
  await expect.poll(() => recovered(page)).toBeGreaterThan(0);
  await expect(hand).toHaveAttribute('src', png);
  expect(await observe(page)).toEqual(before);
});

test('динамические тени переключаются на живом холсте и сохраняются при загрузке партии', async ({ page }) => {
  await trackWebGL(page);
  await startLocal(page);
  const before = await observe(page);
  const buffers = () => page.evaluate(() => window.testGL.board?.shadowMaps.size);
  await expect.poll(buffers).toBeGreaterThan(0);
  await page.evaluate(() => { window.initialBoard = window.testGL.board; });
  const openSettings = async () => {
    await page.getByRole('button', { name: 'Меню партии', exact: true }).click();
    await page.getByRole('button', { name: 'Настройки', exact: true }).click();
  };
  await openSettings();
  const shadows = page.getByRole('group', { name: 'Графика', exact: true })
    .getByRole('checkbox', { name: 'Динамические тени' });
  await expect(shadows).toBeChecked();
  await shadows.uncheck();
  await expect.poll(buffers).toBe(0);
  await shadows.check();
  await expect.poll(buffers).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.initialBoard === window.testGL.board)).toBe(true);
  await shadows.uncheck();
  await page.reload();
  await page.getByRole('button', { name: /^Продолжить/ }).click();
  await expect(page.getByText('Выберите место')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.testGL.board?.allocatedShadowMaps)).toBe(0);
  expect((await observe(page)).board).toEqual(before.board);
  await openSettings();
  await expect(shadows).not.toBeChecked();
});

test('восстановление WebGL без теней сохраняет настройку и обычное сглаживание', async ({ page }) => {
  await trackWebGL(page);
  await startLocal(page);
  const before = await observe(page);
  await expect.poll(() => page.evaluate(() => window.testGL.board?.shadowMaps.size)).toBeGreaterThan(0);
  const supported = await page.evaluate(() => {
    const extension = window.testGL.board.getExtension('WEBGL_lose_context');
    if (!extension) return false;
    window.testGL.blockNextBoards = 1;
    extension.loseContext();
    return true;
  });
  test.skip(!supported, 'Браузер не предоставляет WEBGL_lose_context');
  await expect.poll(() => recovered(page), { timeout: 20_000 }).toBe(1);
  expect((await recoveryHistory(page)).recovery).toContainEqual(expect.objectContaining({
    event: 'board-recovered',
    fields: expect.objectContaining({ reduced: false, shadowsEnabled: false, shadowReason: 'recovery',
      shadowBufferWidth: 0, shadowBufferHeight: 0 }),
  }));
  expect(await page.evaluate(() => ({
    setting: JSON.parse(localStorage.getItem('fiefdom.graphics.v1')).dynamicShadows,
    antialias: window.testGL.board.getContextAttributes().antialias,
    shadowMaps: window.testGL.board.allocatedShadowMaps,
  }))).toEqual({ setting: false, antialias: true, shadowMaps: 0 });
  await expect(page.getByText('Поле восстановлено. Динамические тени отключены в настройках.')).toBeVisible();
  expect(await observe(page)).toEqual(before);
});

test('после потери обоих контекстов и двух отказов доска восстанавливается в аварийном профиле', async ({ page }) => {
  await trackWebGL(page);
  await startLocal(page);
  const hand = page.locator('[data-thumbnail=instance] img');
  await expect(hand).toHaveAttribute('src', /^blob:/);
  const png = await hand.getAttribute('src');
  const before = await observe(page);

  await expect.poll(() => page.evaluate(() => {
    const { board, thumbnail } = window.testGL;
    return Boolean(board && !board.isContextLost() && thumbnail && !thumbnail.isContextLost());
  })).toBe(true);
  const supported = await page.evaluate(async () => {
    const { board, thumbnail } = window.testGL;
    const boardLoss = board?.getExtension('WEBGL_lose_context');
    const thumbnailLoss = thumbnail?.getExtension('WEBGL_lose_context');
    if (!boardLoss || !thumbnailLoss) return false;
    window.testGL.blockNextBoards = 2;
    const lost = new Promise(resolve => thumbnail.canvas.addEventListener('webglcontextlost', resolve, { once: true }));
    thumbnailLoss.loseContext();
    await lost;
    boardLoss.loseContext();
    return true;
  });
  test.skip(!supported, 'Браузер не предоставляет WEBGL_lose_context для обоих контекстов');

  await expect.poll(() => recovered(page), { timeout: 25_000 }).toBe(1);
  const { recovery } = await recoveryHistory(page);
  expect(recovery).toContainEqual(expect.objectContaining({ event: 'thumbnail-context-lost' }));
  const attempts = recovery.filter(({ event }) => ['board-recreate', 'board-context-create-failed', 'board-recovered'].includes(event));
  expect(attempts).toMatchObject([
    { event: 'board-recreate', fields: { attempt: 1, reduced: false } },
    { event: 'board-context-create-failed', fields: { statusMessage: 'Тестовый отказ WebGL' }, context: expect.any(Object) },
    { event: 'board-recreate', fields: { attempt: 2, reduced: false, shadowTrial: true } },
    { event: 'board-context-create-failed', fields: { statusMessage: 'Тестовый отказ WebGL' } },
    { event: 'board-recreate', fields: { attempt: 3, reduced: true } },
    { event: 'board-recovered', fields: { reduced: true, profile: 'emergency', shadowSize: 0, programs: expect.any(Number) } },
  ]);
  expect(attempts[2].time - attempts[1].time).toBeGreaterThanOrEqual(2900);
  const released = recovery.findIndex(({ event }) => event === 'thumbnail-renderer-disposed');
  expect(released).toBeGreaterThanOrEqual(0);
  expect(released).toBeLessThan(recovery.findIndex(({ event }) => event === 'board-recreate'));
  await expect.poll(() => page.evaluate(() => {
    const { board } = window.testGL;
    const { width, height } = board.canvas.getBoundingClientRect();
    return {
      antialias: board.getContextAttributes()?.antialias,
      nativeSize: Math.abs(board.drawingBufferWidth - width) < 1 && Math.abs(board.drawingBufferHeight - height) < 1,
    };
  })).toEqual({ antialias: false, nativeSize: true });
  await expect(hand).toHaveAttribute('src', png);
  expect(await observe(page)).toEqual(before);
  const firstFrame = attempts.at(-1);
  const repeatedFrame = async () => (await recoveryHistory(page))?.recovery?.find(
    ({ event, time }) => event === 'board-recovered' && time > firstFrame.time,
  );
  expect(await loseBoard(page, true)).toBe(true);
  await expect.poll(async () => Boolean(await repeatedFrame())).toBe(true);
  expect((await repeatedFrame()).fields).toMatchObject({
    profile: 'emergency', geometries: firstFrame.fields.geometries, textures: firstFrame.fields.textures,
    programs: firstFrame.fields.programs,
  });
  expect(await observe(page)).toEqual(before);
  await expect(hand).toHaveAttribute('src', png);
  await choose(page, 1, 0);
  await confirm(page, false);
  await expect(hand).toHaveAttribute('src', /^blob:/);
  await expect(hand).not.toHaveAttribute('src', png);
  expect(await page.evaluate(() => window.testGL.peakThumbnails)).toBe(1);
});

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
  await expect(hudPlayer(page, 0).getByTitle('Запас миплов')).toHaveText('7');
  await expect(hudPlayer(page, 1)).toHaveAttribute('aria-current', 'step');
  await choose(page, -1, 0);
  await confirm(page, false);
  await expect.poll(() => observe(page)).toMatchObject({
    players: [{ score: 3, meepleCount: 8 }, { score: 0, meepleCount: 8 }], ghosts: 1, availableMeeples: 0,
  });
  await expect.poll(() => observe(page)).toMatchObject({ phase: 'placeTile', drawn: 'tile_FFFF-M', ghosts: 0 });
  const firstCard = hudPlayer(page, 0);
  await expect(firstCard.getByTitle('Запас миплов')).toHaveText('8');
  await firstCard.click();
  const stats = page.getByRole('dialog', { name: 'Игрок' });
  await expect(stats.getByText('Очки', { exact: true }).locator('xpath=following-sibling::dd[1]')).toHaveText('3');
  await stats.getByRole('button', { name: 'Закрыть' }).click();
  await choose(page, 2, 0, 'monastery');
  await confirm(page, true);
  const skip = page.getByRole('button', { name: /Подсчёт очков · Пропустить/ });
  await expect(skip).toBeVisible();
  await expectFinalScoreOnBoard(page);
  await expect.poll(() => observe(page)).toMatchObject({
    phase: 'gameOver', ghosts: 0, availableMeeples: 0,
    players: [{ score: 5, meepleCount: 8, pointsByCategory: { road: 3, monastery: 2 } }, { score: 0 }],
  });
  await expect(page.getByText('Итоги партии', { exact: true }).first()).toBeVisible();
  await expect(skip).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Выйти в лобби' }).click();
  await page.getByRole('dialog', { name: 'Выйти в лобби?' }).getByRole('button', { name: 'Выйти', exact: true }).click();
  await page.getByRole('button', { name: 'Локальная игра', exact: true }).click();
  await page.getByRole('button', { name: 'Начать игру', exact: true }).click();
  await expect.poll(() => observe(page)).toMatchObject({
    phase: 'placeTile', ghosts: 0, animations: 0, board: ['0,0'],
    players: [{ score: 0, meepleCount: 8 }, { score: 0, meepleCount: 8 }],
  });
  await expect(page.getByText('Итоги партии', { exact: true })).toHaveCount(0);
});

test('сетевая партия: отдельные контексты, приватная рука и переподключение до и после принятия', async ({ page, browser, viewport, isMobile, hasTouch }) => {
  await trackWebGL(page);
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
    await expect(page.locator('.board-3d canvas')).toBeVisible();
    const connection = () => page.evaluate(async path => {
      const socket = (await import(path)).getSocket();
      return { connected: socket.connected, id: socket.id };
    }, socketModule);
    const originalConnection = await connection();
    const hand = page.locator('[data-thumbnail=instance] img');
    await expect(hand).toHaveAttribute('src', /^blob:/);
    const png = await hand.getAttribute('src');
    if (await loseBoard(page, true)) {
      await expect.poll(() => recovered(page)).toBeGreaterThan(0);
      expect(await connection()).toEqual(originalConnection);
      expect(await observe(page)).toEqual(first);
      await expect(hand).toHaveAttribute('src', png);
    }

    await choose(page, 1, 0, 'road_s');
    const sync = await page.evaluate(async path => {
      const { getSocket } = await import(path);
      const socket = getSocket();
      return new Promise(resolve => {
        const onUpdate = ({ resync }) => {
          if (!resync) return;
          socket.off('game:state-update', onUpdate);
          resolve(true);
        };
        socket.on('game:state-update', onUpdate);
        socket.emit('game:request-sync');
      });
    }, socketModule);
    expect(sync).toBe(true);
    await expect.poll(() => observe(page)).toMatchObject({ phase: 'placeMeeple', previews: true });
    await expect(page.getByRole('button', { name: 'Поставить', exact: true })).toBeEnabled();
    await page.reload();
    const profile = page.getByRole('button', { name: 'Профиль игрока' });
    const profileColor = page.getByRole('button', { name: 'Фиолетовый', exact: true });
    await profile.click();
    await page.getByRole('textbox', { name: 'Имя игрока' }).fill('Новый профиль');
    await profileColor.click();
    await page.getByRole('button', { name: 'Готово', exact: true }).click();
    const newColor = await page.evaluate(() => localStorage.getItem('Fiefdom_player_color'));
    expect(first.players[0].color).not.toBe(newColor);
    await page.getByRole('button', { name: /Продолжить/ }).click();
    await expect.poll(() => observe(page)).toMatchObject({
      phase: 'placeTile', board: ['0,0'], ghosts: 0, previews: false, players: first.players,
    });
    await choose(page, 1, 0, 'road_s');
    // Тест теряет первый снимок принятого хода и его ACK. Дальнейший обмен идёт через реальный сокет.
    await page.evaluate(async path => {
      const { getSocket } = await import(path);
      const socket = getSocket();
      const listeners = socket.listeners('game:state-update');
      socket.off('game:state-update');
      socket.on('game:state-update', function dropOne(update) {
        socket.off('game:state-update', dropOne);
        for (const listener of listeners) socket.on('game:state-update', listener);
        if (update.presentation?.kind !== 'move') for (const listener of listeners) listener(update);
      });
      const emit = socket.emitWithAck;
      window.moveAttempts = [];
      socket.emitWithAck = async function (...args) {
        if (args[0] !== 'game:commit-move') return emit.apply(this, args);
        window.moveAttempts.push(args[1]);
        const ack = await emit.apply(this, args);
        if (window.moveAttempts.length === 1) throw new Error('В тесте потерян ACK');
        socket.emitWithAck = emit;
        return ack;
      };
    }, socketModule);
    await confirm(page, true);
    await expect.poll(() => page.evaluate(() => window.moveAttempts?.length)).toBe(2);
    const attempts = await page.evaluate(() => window.moveAttempts);
    expect(attempts[0]).toEqual(attempts[1]);
    await expect.poll(() => observe(guest)).toMatchObject({ phase: 'placeTile', drawn: 'tile_FFRF-M', board: ['0,0', '1,0'] });
    const second = await observe(guest);
    expect(second.active).toBe(second.playerId);
    expect(second.players[0].meepleCount).toBe(7);
    expect((await observe(page)).drawn).toBeUndefined();
    await expect(hudPlayer(guest, 0).getByTitle('Запас миплов')).toHaveText('7');
    await expect(hudPlayer(guest, 1)).toHaveAttribute('aria-current', 'step');
    await expect(hudPlayer(guest, 1).getByTitle('Остаток времени на партию')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Разместить', exact: true })).toHaveCount(0);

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
    await guest.evaluate(async ({ path, socketPath }) => {
      const { useGameStore } = await import(path);
      const { getSocket } = await import(socketPath);
      const socket = getSocket();
      socket.once('lobby:reconnect-success', ({ snapshot }) => {
        window.finalReconnect = snapshot.gameState.phase;
      });
      const stop = useGameStore.subscribe(state => {
        if (state.phase !== 'endTurn' || state.players[0]?.score !== 5 || !state.ghostMeeples.length) return;
        stop();
        queueMicrotask(() => {
          socket.disconnect();
          socket.connect();
        });
      });
    }, { path: storeModule, socketPath: socketModule });
    await confirm(page, true);
    await expectFinalScoreOnBoard(page);
    await expect(page.getByRole('button', { name: /Подсчёт очков · Пропустить/ })).toHaveCount(0);
    await expect.poll(() => guest.evaluate(() => window.finalReconnect)).toBe('gameOver');
    for (const client of [page, guest]) {
      await expect.poll(() => observe(client)).toMatchObject({
        phase: 'gameOver', ghosts: 0, availableMeeples: 0, drawn: undefined,
        players: [{ score: 5, meepleCount: 8, pointsByCategory: { road: 3, monastery: 2 } }, { score: 0 }],
      });
    }
    await page.getByRole('button', { name: 'Выйти в лобби' }).click();
    await page.getByRole('dialog', { name: 'Выйти в лобби?' }).getByRole('button', { name: 'Выйти', exact: true }).click();
    await expect(profile).toHaveText('Новый профиль');
    await page.reload();
    await expect(profile).toHaveText('Новый профиль');
    await profile.click();
    await expect(profileColor).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Локальная игра', exact: true }).click();
    await page.getByRole('button', { name: 'Начать игру', exact: true }).click();
    await expect.poll(async () => (await observe(page)).players[0]).toMatchObject({
      name: 'Новый профиль', color: newColor,
    });
  } finally {
    await peer.close();
  }
});
test('один тайл завершает город и два монастыря, их анимации перекрываются', async ({ page }) => {
  await trackWebGL(page);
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
  await expect(page.locator('[data-thumbnail=instance] img')).toHaveAttribute('src', /^blob:/);

  // При программном рендере браузер может обработать несколько таймеров
  // между опросами Playwright. Фиксируем короткую фазу по её переходу в store.
  await page.evaluate(async path => {
    const { useGameStore } = await import(path);
    window.regionsPlayedTogether = null;
    window.cityContextLost = false;
    const unsubscribe = useGameStore.subscribe(state => {
      if (state.completionAnimations.length !== 3) return;
      window.regionsPlayedTogether = {
        phase: state.phase,
        animations: state.completionAnimations.map(({ region }) => region.type).sort(),
        ghosts: state.ghostMeeples.length,
        players: state.players.map(({ score, meepleCount }) => ({ score, meepleCount })),
      };
      const board = window.testGL.board;
      const extension = board?.getExtension('WEBGL_lose_context');
      const thumbnail = window.testGL.thumbnail?.getExtension('WEBGL_lose_context');
      if (extension) {
        window.cityContextLost = true;
        board.canvas.addEventListener('webglcontextlost', () => {
          setTimeout(() => extension.restoreContext(), 300);
        }, { once: true });
        extension.loseContext();
        thumbnail?.loseContext();
      }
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
  if (await page.evaluate(() => window.cityContextLost)) {
    await expect.poll(() => recovered(page)).toBeGreaterThan(0);
  }
  await expect.poll(() => page.evaluate(key => {
    const { history = [] } = JSON.parse(localStorage.getItem(key) ?? '{}');
    return history.filter(({ fields }) => typeof fields?.cpuSubmitMs === 'number').map(({ event }) => event);
  }, reportsKey)).toEqual(expect.arrayContaining([
    'city-walls-drawn', 'city-sdf-drawn', 'city-houses-drawn', 'city-flags-drawn', 'completion-highlight-drawn',
  ]));
});

test('сервер отклоняет несовместимую версию и WebSocket с чужим Origin', async ({ page, context }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Сетевая игра', exact: true })).toBeEnabled();
  await page.evaluate(async path => {
    const { getSocket } = await import(path);
    const socket = getSocket();
    socket.disconnect();
    socket.auth = { protocolVersion: -1 };
    socket.connect();
  }, socketModule);
  await expect.poll(() => page.evaluate(async ({ path, socketPath }) => {
    const { getSocket } = await import(socketPath);
    const { useGameStore } = await import(path);
    const socket = getSocket();
    return { connected: socket.connected, retries: socket.active, error: useGameStore.getState().connectionError };
  }, { path: storeModule, socketPath: socketModule })).toMatchObject({
    connected: false, retries: false, error: expect.stringContaining('несовместимы'),
  });

  // Страница на порту сервера отправляет реальный Origin, отсутствующий в списке клиента.
  const foreign = await context.newPage();
  try {
    await foreign.goto('http://127.0.0.1:3017/health');
    const accepted = await foreign.evaluate(() => new Promise(resolve => {
      const socket = new WebSocket('ws://127.0.0.1:3017/socket.io/?EIO=4&transport=websocket');
      socket.addEventListener('open', () => { resolve(true); socket.close(); }, { once: true });
      socket.addEventListener('error', () => resolve(false), { once: true });
    }));
    expect(accepted).toBe(false);
  } finally {
    await foreign.close();
  }
});
