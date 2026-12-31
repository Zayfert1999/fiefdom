/** Браузерные игровые сценарии проверяют команды, сетевую синхронизацию и миниатюры HUD на двух viewport. */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { io } from 'socket.io-client';
import { PROTOCOL_VERSION } from '@fiefdom/shared/protocol/events';
import { ANIMATION_TIMING } from '@fiefdom/shared/game/animationTiming';

// Canvas не содержит DOM-локаторов для клеток и фигур. Эти два действия идут
// через те же методы выбора, которые Three.js вызывает при попадании указателя.
const storeModule = '/src/state/useGameStore.ts';
const socketModule = '/src/network/socket.ts';
const hudPlayer = (page, index) => page.getByRole('button', { name: /^Статистика ·/ }).nth(index);
const reportsKey = 'fiefdom.diagnostics.v1';
const logs = page => page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? '{}').history ?? [], reportsKey);
const markerState = page => page.evaluate(async path => {
  const { useGameStore } = await import(path);
  const { lastPlacedTiles, tileMarkerStarts } = useGameStore.getState();
  return { marks: lastPlacedTiles.size, starts: [...tileMarkerStarts.keys()] };
}, storeModule);

async function trackWebGL(page) {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    const liveThumbnails = new Set();
    window.testGL = { board: null, thumbnail: null, peakThumbnails: 0 };
    HTMLCanvasElement.prototype.getContext = function (type, options) {
      if (type !== 'webgl2') return getContext.call(this, type, options);
      const key = this.isConnected ? 'board' : 'thumbnail';
      const gl = getContext.call(this, type, options);
      if (gl) {
        if (key === 'board' && window.testGL.board !== gl) {
          const bind = gl.bindFramebuffer.bind(gl);
          const storage = gl.renderbufferStorage.bind(gl);
          const remove = gl.deleteFramebuffer.bind(gl);
          const clear = gl.clear.bind(gl);
          let drawBuffer = null;
          gl.allocatedShadowMaps = 0;
          gl.shadowPasses = 0;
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
          gl.clear = mask => {
            if ((mask & gl.DEPTH_BUFFER_BIT) && gl.shadowMaps.has(drawBuffer)) gl.shadowPasses++;
            clear(mask);
          };
        }
        window.testGL[key] = gl;
        if (key === 'thumbnail') {
          for (const context of liveThumbnails) if (context.isContextLost()) liveThumbnails.delete(context);
          liveThumbnails.add(gl);
          window.testGL.peakThumbnails = Math.max(window.testGL.peakThumbnails, liveThumbnails.size);
        }
      }
      return gl;
    };
  });
}

async function loseBoard(page, alsoThumbnail = false) {
  await expect.poll(() => page.evaluate(alsoThumbnail => Boolean(window.testGL.board
    && (!alsoThumbnail || window.testGL.thumbnail)), alsoThumbnail)).toBe(true);
  return page.evaluate(async alsoThumbnail => {
    const { board, thumbnail } = window.testGL;
    const contexts = alsoThumbnail ? [board, thumbnail] : [board];
    const extensions = contexts.map(context => context.getExtension('WEBGL_lose_context'));
    if (extensions.some(extension => !extension)) return false;
    await Promise.all(contexts.map((context, index) => new Promise(resolve => {
      context.canvas.addEventListener('webglcontextlost', resolve, { once: true });
      extensions[index].loseContext();
    })));
    await new Promise(resolve => setTimeout(resolve, 300));
    extensions.forEach(extension => extension.restoreContext());
    return true;
  }, alsoThumbnail);
}

async function observe(page) {
  return page.evaluate(async path => {
    const { useGameStore } = await import(path);
    const s = useGameStore.getState();
    return {
      playerId: s.playerId,
      players: s.players.map(({ name, color, score, inventory, pointsByCategory }) => ({ name, color, score, meepleReserve: inventory.meeple.available, pointsByCategory })),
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
      availableMeeples: [...s.board.values()].flatMap(tile => tile.units ?? []).filter(unit => !unit.isTemporary).length,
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
      useGameStore.getState().selectUnitAction({ type: 'placeUnit', unitType: 'meeple', featureId: feature }, { x: 50, y: 50 });
    }, { path: storeModule, feature });
  }
}

async function confirm(page, hasMeeple) {
  await page.getByRole('button', { name: hasMeeple ? 'Поставить' : 'Пропустить', exact: true }).click();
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

test('меню и доска открываются до загрузки декора и переживают отказ отдельных GLB', async ({ page }) => {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/models/nature/tree_oak.glb', async route => {
    await pending;
    await route.abort();
  });
  await page.route('**/models/well_open.glb', route => route.abort());
  await page.route('**/models/city_flag.glb', route => route.abort());
  await trackWebGL(page);
  try {
    await startLocal(page);
    await expect.poll(() => page.evaluate(() => !!window.testGL.board)).toBe(true);
  } finally {
    release();
  }
  await expect(page.locator('[data-thumbnail=instance] img')).toHaveAttribute('src', /^blob:/);
  expect(await page.evaluate(async () => {
    const { hasTileModel } = await import('/src/renderer3d/tiles/tileModelRegistry.ts');
    return ['tree_oak', 'tree_pine', 'well_open', 'well_roof', 'garden', 'monastery', 'shield'].map(hasTileModel);
  })).toEqual([false, true, false, false, true, true, true]);
  expect(errors).toEqual([]);
});

test('без обязательного монастыря запуск показывает ошибку ресурсов', async ({ page }) => {
  await page.route('**/models/monastery.glb', route => route.abort());
  await page.goto('/');
  await expect(page.getByText('Не удалось загрузить ресурсы игры.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Локальная игра', exact: true })).toHaveCount(0);
});

test('миниатюры руки и колоды повторно используют WebP при отмене и изменении остатка', async ({ page }) => {
  await trackWebGL(page);
  await startLocal(page);
  const hand = page.locator('[data-thumbnail=instance] img');
  await expect(hand).toHaveAttribute('src', /^blob:/);
  expect(await hand.evaluate(async img => {
    const blob = await (await fetch(img.src)).blob();
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    context.drawImage(bitmap, 0, 0);
    return { type: blob.type, width: bitmap.width, height: bitmap.height,
      alpha: context.getImageData(0, 0, 1, 1).data[3] };
  })).toEqual({ type: 'image/webp', width: 256, height: 256, alpha: 0 });
  await page.evaluate(() => { window.initialThumbnail = window.testGL.thumbnail; });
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
  expect(await page.evaluate(() => window.initialThumbnail === window.testGL.thumbnail)).toBe(true);
});

test('штатное восстановление WebGL и ручной повтор сохраняют партию и миниатюры', async ({ page }) => {
  await trackWebGL(page);
  await startLocal(page);
  const hand = page.locator('[data-thumbnail=instance] img');
  await expect(hand).toHaveAttribute('src', /^blob:/);
  const image = await hand.getAttribute('src');
  const before = await observe(page);
  await expect.poll(() => page.evaluate(() => Boolean(window.testGL.board))).toBe(true);
  await page.evaluate(() => {
    window.initialBoard = window.testGL.board;
    window.initialThumbnail = window.testGL.thumbnail;
  });
  const supported = await loseBoard(page, true);
  test.skip(!supported, 'Браузер не предоставляет WEBGL_lose_context');
  await expect.poll(async () => (await logs(page)).map(({ event }) => event)).toEqual(expect.arrayContaining([
    'board-recovered', 'thumbnail-context-restored',
  ]));
  expect(await page.evaluate(() => ({
    board: window.initialBoard === window.testGL.board,
    thumbnail: window.initialThumbnail === window.testGL.thumbnail,
  }))).toEqual({ board: true, thumbnail: true });
  await expect(hand).toHaveAttribute('src', image);
  expect(await observe(page)).toEqual(before);

  await page.evaluate(() => window.testGL.board.getExtension('WEBGL_lose_context').loseContext());
  const retry = page.getByRole('button', { name: 'Попробовать снова' });
  await expect(retry).toBeVisible();
  expect(await page.evaluate(() => window.testGL.board === window.initialBoard)).toBe(true);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Скачать отчёт об ошибке' }).click();
  const file = await download;
  expect(JSON.parse(await readFile(await file.path(), 'utf8'))).toMatchObject({
    origin: { event: 'board-context-lost' },
    context: { board: { lost: true } },
    recovery: expect.arrayContaining([expect.objectContaining({ event: 'board-restore-timeout' })]),
  });
  await retry.click();
  await expect.poll(() => page.evaluate(() => window.initialBoard !== window.testGL.board
    && !window.testGL.board.isContextLost())).toBe(true);
  await expect(hand).toHaveAttribute('src', image);
  expect(await observe(page)).toEqual(before);
  await choose(page, 1, 0);
  await confirm(page, false);
  await expect(hand).toHaveAttribute('src', /^blob:/);
  await expect(hand).not.toHaveAttribute('src', image);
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

test('солнечная тень следует за примеркой, а при ожидании выбора фигуры карта остаётся в кеше', async ({ page }) => {
  await trackWebGL(page);
  await startLocal(page);
  const passes = () => page.evaluate(() => window.testGL.board?.shadowPasses ?? 0);
  const idlePasses = () => page.evaluate(async () => {
    const gl = window.testGL.board;
    const previous = gl.shadowPasses;
    for (let frame = 0; frame < 8; frame++) {
      await new Promise(resolve => requestAnimationFrame(resolve));
    }
    return gl.shadowPasses - previous;
  });
  await expect.poll(passes).toBeGreaterThan(0);
  await expect.poll(idlePasses).toBe(0);
  const initial = await passes();
  await page.evaluate(async path => (await import(path)).useGameStore.getState().startPreview(0, 1), storeModule);
  await expect.poll(passes).toBeGreaterThan(initial);
  await expect.poll(() => page.evaluate(async () => {
    const { previewTileHeight } = await import('/tests/e2e/fixtures.ts');
    const gl = window.testGL.board;
    // Сначала даём закончиться подъёму, чтобы считать проходы от покачивания.
    const settle = performance.now() + 800;
    while (performance.now() < settle) await new Promise(resolve => requestAnimationFrame(resolve));
    const previous = gl.shadowPasses;
    const end = performance.now() + 1700;
    let min = Infinity;
    let max = -Infinity;
    while (performance.now() < end) {
      await new Promise(resolve => requestAnimationFrame(resolve));
      const height = previewTileHeight();
      min = Math.min(min, height);
      max = Math.max(max, height);
    }
    return { rocking: max - min > 1, updating: gl.shadowPasses - previous > 2 };
  })).toEqual({ rocking: true, updating: true });
  await page.getByRole('button', { name: 'Разместить', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Пропустить', exact: true })).toBeVisible();
  await expect.poll(idlePasses).toBe(0);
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
  expect(before.players[0].meepleReserve).toBe(6);
  await expect(hudPlayer(page, 0).getByTitle('Запас юнитов')).toHaveText('6');
  await expect(hudPlayer(page, 1)).toHaveAttribute('aria-current', 'step');
  await choose(page, -1, 0);
  await confirm(page, false);
  await expect.poll(() => observe(page)).toMatchObject({
    players: [{ score: 3, meepleReserve: 7 }, { score: 0, meepleReserve: 7 }], ghosts: 1, availableMeeples: 0,
  });
  await expect.poll(() => observe(page)).toMatchObject({ phase: 'placeTile', drawn: 'tile_FFFF-M', ghosts: 0 });
  expect(await markerState(page)).toEqual({ marks: 2, starts: ['1,0', '-1,0'] });
  await page.reload();
  await page.getByRole('button', { name: /Продолжить/ }).click();
  await expect.poll(() => markerState(page)).toEqual({ marks: 2, starts: [] });
  await expect.poll(() => observe(page)).toMatchObject({ phase: 'placeTile', drawn: 'tile_FFFF-M' });
  const firstCard = hudPlayer(page, 0);
  await expect(firstCard.getByTitle('Запас юнитов')).toHaveText('7');
  await firstCard.click();
  const stats = page.getByRole('dialog', { name: 'Игрок' });
  await expect(stats.getByRole('region', { name: 'Очки' }).getByText('Итого', { exact: true })
    .locator('xpath=following-sibling::dd[1]')).toHaveText('3');
  await stats.getByRole('button', { name: 'Закрыть' }).click();
  await choose(page, 2, 0, 'monastery');
  await confirm(page, true);
  const skip = page.getByRole('button', { name: /Подсчёт очков · Пропустить/ });
  await expect(skip).toBeVisible();
  await expectFinalScoreOnBoard(page);
  await expect.poll(() => observe(page)).toMatchObject({
    phase: 'gameOver', ghosts: 0, availableMeeples: 0,
    players: [{ score: 5, meepleReserve: 7, pointsByCategory: { road: 3, monastery: 2 } }, { score: 0 }],
  });
  await expect(page.getByText('Итоги партии', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('table', { name: 'Очки по категориям' }).getByText('Сады', { exact: true })).toHaveCount(0);
  await expect(skip).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Выйти в лобби' }).click();
  await page.getByRole('dialog', { name: 'Выйти в лобби?' }).getByRole('button', { name: 'Выйти', exact: true }).click();
  await page.getByRole('button', { name: 'Локальная игра', exact: true }).click();
  await page.getByRole('button', { name: 'Начать игру', exact: true }).click();
  await expect.poll(() => observe(page)).toMatchObject({
    phase: 'placeTile', ghosts: 0, animations: 0, board: ['0,0'],
    players: [{ score: 0, meepleReserve: 7 }, { score: 0, meepleReserve: 7 }],
  });
  await expect(page.getByText('Итоги партии', { exact: true })).toHaveCount(0);
});

async function startNetworkPair(page, guest, { abbots = false, rememberedAbbots = false } = {}) {
  await Promise.all([page.goto('/'), guest.goto('/')]);
  await page.getByRole('button', { name: 'Сетевая игра', exact: true }).click();
  await page.getByRole('button', { name: 'Создать комнату', exact: true }).click();
  const hostAbbots = page.getByRole('checkbox', { name: 'Аббаты и сады', exact: true });
  const guestAbbots = guest.getByRole('checkbox', { name: 'Аббаты и сады', exact: true });
  await expect(hostAbbots).toBeChecked({ checked: rememberedAbbots });
  await hostAbbots.setChecked(abbots);
  await page.getByRole('button', { name: 'Создать', exact: true }).click();
  await expect(page.locator('[data-screen=waiting]')).toBeVisible();
  await guest.getByRole('button', { name: 'Сетевая игра', exact: true }).click();
  await guest.locator('li button:enabled').first().click();
  await expect(guestAbbots).toBeDisabled();
  const changeConfig = (target, expansions) => target.evaluate(async expansions => {
    const { getSocket } = await import('/src/network/socket.ts');
    const socket = getSocket();
    return new Promise(resolve => {
      socket.once('error', resolve);
      socket.emit('lobby:set-game-config', { expansions });
    });
  }, expansions);
  if (abbots) {
    await expect(guestAbbots).toBeChecked();
    const guestDetails = guest.getByRole('button', { name: 'Аббаты и сады', exact: true });
    await guestDetails.click();
    await expect(guest.getByText(/^Каждый игрок получает одного аббата\./)).toBeVisible();
    await expect(guestAbbots).toBeDisabled();
    await hostAbbots.click();
    await expect(hostAbbots).not.toBeChecked();
    await expect(guestAbbots).not.toBeChecked();
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('fiefdom.expansions.v1')).expansions)).toEqual([]);
    expect(await changeConfig(guest, ['abbots'])).toMatchObject({ code: 'NOT_HOST' });
    expect(await changeConfig(page, ['missing'])).toMatchObject({ code: 'INVALID_DATA' });
    await expect(hostAbbots).not.toBeChecked();
    await hostAbbots.click();
    await expect(hostAbbots).toBeChecked();
    await expect(guestAbbots).toBeChecked();
  }
  await guest.getByRole('button', { name: 'Готов', exact: true }).click();
  await page.getByRole('button', { name: 'Готов', exact: true }).click();
  await page.getByRole('button', { name: 'Начать игру', exact: true }).click();
  await expect.poll(() => observe(page)).toMatchObject({ phase: 'placeTile', drawn: abbots ? 'tile_CFFF-G' : 'tile_FFRF-M', deck: 0 });
  if (abbots) expect(await changeConfig(page, [])).toMatchObject({ code: 'GAME_ALREADY_STARTED' });
  const first = await observe(page);
  await expect.poll(() => observe(guest)).toMatchObject({ active: first.playerId, board: ['0,0'], drawn: undefined, deck: 0 });
  await expect(page.locator('.board-3d canvas')).toBeVisible();
  return first;
}

test('аббаты в локальной партии: выбор дополнения, ноль в итогах и новая базовая партия', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Локальная игра', exact: true }).click();
  const expansion = page.getByRole('checkbox', { name: 'Аббаты и сады', exact: true });
  const details = page.getByRole('button', { name: 'Аббаты и сады', exact: true });
  const description = page.getByText(/^Каждый игрок получает одного аббата\./);
  await expect(description).toBeHidden();
  await details.click();
  await expect(details).toHaveAttribute('aria-expanded', 'true');
  await expect(description).toBeVisible();
  await expect(expansion).not.toBeChecked();
  await expansion.check();
  await expect(description).toBeVisible();
  await details.click();
  await expect(description).toBeHidden();
  await expect(expansion).toBeChecked();
  await page.evaluate(async path => {
    const { useGameStore } = await import(path);
    const initGame = useGameStore.getState().initGame;
    useGameStore.setState({
      initGame: (...args) => {
        initGame(...args);
        const garden = useGameStore.getState().deck.find(tile => tile.id === 'tile_CFFF-G');
        useGameStore.setState({ deck: [garden], deckCount: 1 });
      },
    });
  }, storeModule);
  const start = () => page.getByRole('button', { name: 'Начать игру', exact: true }).click();
  await start();
  await expect(page.getByTitle('Запас юнитов')).toHaveText(['8', '8']);
  await expect.poll(() => observe(page)).toMatchObject({ phase: 'placeTile', drawn: 'tile_CFFF-G' });
  await page.reload();
  await page.getByRole('button', { name: /Продолжить/ }).click();
  await expect.poll(() => observe(page)).toMatchObject({ phase: 'placeTile', drawn: 'tile_CFFF-G' });
  await expect(page.getByTitle('Запас юнитов')).toHaveText(['8', '8']);
  await hudPlayer(page, 0).click();
  const stats = page.getByRole('dialog', { name: 'Игрок' });
  await expect(stats.getByRole('region', { name: 'Очки' }).getByText('Сады', { exact: true })
    .locator('xpath=following-sibling::dd[1]')).toHaveText('0');
  await stats.getByRole('button', { name: 'Закрыть' }).click();
  await choose(page, 0, 1);
  await confirm(page, false);
  const table = page.getByRole('table', { name: 'Очки по категориям' });
  await expect(table).toBeVisible();
  expect(await table.evaluate(element => {
    const scores = ['Города', 'Дороги', 'Монастыри', 'Сады', 'Поля'];
    const headers = [...element.querySelectorAll('th')].map(header => header.textContent.trim());
    const garden = [...element.querySelectorAll('th')].find(header => header.textContent.trim() === 'Сады');
    const values = garden.closest('thead')
      ? [...element.querySelectorAll('tbody tr')].map(row => row.children[garden.cellIndex].textContent)
      : [...garden.parentElement.querySelectorAll('td')].map(cell => cell.textContent);
    return { categories: headers.filter(name => scores.includes(name)), values };
  })).toEqual({ categories: ['Города', 'Дороги', 'Монастыри', 'Сады'], values: ['0', '0'] });
  await page.getByRole('button', { name: 'Выйти в лобби' }).click();
  await page.getByRole('dialog', { name: 'Выйти в лобби?' }).getByRole('button', { name: 'Выйти', exact: true }).click();
  await page.getByRole('button', { name: 'Локальная игра', exact: true }).click();
  await expect(expansion).toBeChecked();
  await expansion.uncheck();
  await page.reload();
  await page.getByRole('button', { name: 'Локальная игра', exact: true }).click();
  await expect(expansion).not.toBeChecked();
  await start();
  await expect.poll(() => observe(page)).toMatchObject({ phase: 'placeTile', board: ['0,0'], ghosts: 0, animations: 0,
    players: [{ score: 0, meepleReserve: 7 }, { score: 0, meepleReserve: 7 }] });
  await expect(page.getByTitle('Запас юнитов')).toHaveText(['7', '7']);
  await hudPlayer(page, 0).click();
  await expect(stats.getByText('Сады', { exact: true })).toHaveCount(0);
});

test('фермеры локально: предпочтение подсветки, финальный показ и результаты пяти игроков', async ({ page, isMobile }) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 760 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Как играть?', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Дополнения', exact: true }).click();
  await expect(page.getByRole('dialog').getByText('Фермеры и поля', { exact: true })).toBeVisible();
  await expect(page.getByRole('dialog').getByText('Аббаты и сады', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Понятно', exact: true }).click();
  const openLobby = () => page.getByRole('button', { name: 'Локальная игра', exact: true }).click();
  await openLobby();
  const farmers = page.getByRole('checkbox', { name: 'Фермеры и поля', exact: true });
  const highlights = page.getByRole('checkbox', { name: 'Подсветка занятых полей', exact: true });
  await expect(farmers).not.toBeChecked();
  await expect(highlights).toHaveCount(0);
  await farmers.check();
  await expect(highlights).toBeChecked();
  await highlights.uncheck();
  await farmers.uncheck();
  await expect(highlights).toHaveCount(0);
  await page.reload();
  await openLobby();
  await expect(farmers).not.toBeChecked();
  await farmers.check();
  await expect(highlights).not.toBeChecked();
  const addPlayer = page.getByRole('button', { name: 'Добавить игрока', exact: true });
  for (let index = 0; index < 3; index++) await addPlayer.click();
  await page.evaluate(async path => {
    const { useGameStore } = await import(path);
    const { initGame } = useGameStore.getState();
    useGameStore.setState({
      initGame: (...args) => {
        initGame(...args);
        const cap = useGameStore.getState().deck.find(tile => tile.id === 'tile_FFRF-M');
        useGameStore.setState({ deck: [cap], deckCount: 1 });
      },
    });
  }, storeModule);
  await page.getByRole('button', { name: 'Начать игру', exact: true }).click();
  await expect.poll(() => observe(page)).toMatchObject({ phase: 'placeTile', drawn: 'tile_FFRF-M' });
  await expect(page.getByTitle('Запас юнитов')).toHaveCount(5);
  await page.getByRole('button', { name: 'Меню партии', exact: true }).click();
  await page.getByRole('button', { name: 'Как играть?', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Дополнения', exact: true }).click();
  await expect(page.getByRole('dialog').getByText('Фермеры и поля', { exact: true })).toBeVisible();
  await expect(page.getByRole('dialog').getByText('Аббаты и сады', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Понятно', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Закрыть', exact: true }).click();

  await choose(page, 1, 0);
  const draft = await page.evaluate(async path => {
    const { useGameStore } = await import(path);
    const { selectFieldHighlights } = await import('/src/renderer3d/overlays/regionHighlights.ts');
    const state = useGameStore.getState();
    const fields = state.moveSnapshot.drawnTile.features.filter(({ type }) => type === 'field');
    const action = state.unitActionDraft.actions.find(candidate => fields.some(({ id }) => id === candidate.featureId));
    if (action) state.selectUnitAction(action, { x: 50, y: 50 });
    return { position: action?.featureId, highlights: selectFieldHighlights(state) };
  }, storeModule);
  expect(draft.position).toBeTruthy();
  expect(draft.highlights).toBe(false);
  await confirm(page, true);
  await expect.poll(() => observe(page)).toMatchObject({ phase: 'endTurn', ghosts: 1 });
  const table = page.getByRole('table', { name: 'Очки по категориям' });
  await expect(table.getByText('Поля', { exact: true })).toBeVisible();
  await expect(table.getByText('Сады', { exact: true })).toHaveCount(0);
  await expect.poll(() => observe(page)).toMatchObject({
    phase: 'gameOver', ghosts: 0, availableMeeples: 0,
    players: Array.from({ length: 5 }, () => ({ score: 0, meepleReserve: 7, pointsByCategory: { field: 0 } })),
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('фермеры в комнате: настройка хоста видна гостю и восстанавливается после переподключения', async ({ page, browser, viewport, isMobile, hasTouch }) => {
  const peer = await browser.newContext({ viewport, isMobile, hasTouch, locale: 'ru-RU' });
  try {
    const guest = await peer.newPage();
    await guest.addInitScript(() => localStorage.setItem('fiefdom.expansions.v1', JSON.stringify({ expansions: [], showRegions: true })));
    await Promise.all([page.goto('/'), guest.goto('/')]);
    await page.getByRole('button', { name: 'Сетевая игра', exact: true }).click();
    await page.getByRole('button', { name: 'Создать комнату', exact: true }).click();
    const farmers = target => target.getByRole('checkbox', { name: 'Фермеры и поля', exact: true });
    const highlights = target => target.getByRole('checkbox', { name: 'Подсветка занятых полей', exact: true });
    await farmers(page).check();
    await expect(highlights(page)).toBeChecked();
    await page.getByRole('button', { name: 'Создать', exact: true }).click();
    await expect(page.locator('[data-screen=waiting]')).toBeVisible();
    await guest.getByRole('button', { name: 'Сетевая игра', exact: true }).click();
    await guest.locator('li button:enabled').first().click();
    await expect(farmers(guest)).toBeChecked();
    await expect(highlights(guest)).toBeChecked();
    await expect(highlights(guest)).toBeDisabled();
    await highlights(page).click();
    await expect(highlights(page)).not.toBeChecked();
    await expect(highlights(guest)).not.toBeChecked();

    await guest.getByRole('button', { name: 'Готов', exact: true }).click();
    await page.getByRole('button', { name: 'Готов', exact: true }).click();
    await page.getByRole('button', { name: 'Начать игру', exact: true }).click();
    await expect.poll(() => observe(guest)).toMatchObject({ board: ['0,0'] });
    await guest.reload();
    await guest.getByRole('button', { name: /Продолжить/ }).click();
    const snapshot = target => target.evaluate(async path => {
      const { useGameStore } = await import(path);
      const state = useGameStore.getState();
      return {
        expansions: state.content?.expansions.map(({ id }) => id),
        showRegions: state.showRegions,
        preferences: JSON.parse(localStorage.getItem('fiefdom.expansions.v1')),
      };
    }, storeModule);
    await expect.poll(() => snapshot(page)).toEqual({
      expansions: ['base', 'farmers'], showRegions: false, preferences: { expansions: ['farmers'], showRegions: false },
    });
    await expect.poll(() => snapshot(guest)).toEqual({
      expansions: ['base', 'farmers'], showRegions: false, preferences: { expansions: [], showRegions: true },
    });
  } finally {
    await peer.close();
  }
});

test('тост о ходе соперника показывает нужный тайл и сохраняет примерку', async ({ page, browser, viewport, isMobile, hasTouch }, testInfo) => {
  const peer = await browser.newContext({ viewport, isMobile, hasTouch, locale: 'ru-RU' });
  try {
    const guest = await peer.newPage();
    if (isMobile) await guest.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => localStorage.setItem('Fiefdom_player_name', 'Ольга'));
    await guest.addInitScript(() => localStorage.setItem('Fiefdom_player_name', 'Анна'));
    await startNetworkPair(page, guest);
    await guest.evaluate(async path => {
      const { useGameStore } = await import(path);
      const stop = useGameStore.subscribe(state => {
        if (!state.placementAnimation) return;
        const start = state.tileMarkerStarts.get('1,0');
        if (start === undefined) return;
        window.markerDelay = start - state.placementAnimation.startTime;
        stop();
      });
    }, storeModule);
    await choose(page, 1, 0, 'road_s');
    await confirm(page, true);

    const action = guest.getByRole('button', { name: /Ольга · Новый тайл с миплом.*Показать на поле/ });
    await expect(action).toBeInViewport();
    await action.focus();
    expect(await guest.evaluate(() => window.markerDelay)).toBe(ANIMATION_TIMING.tileBeatMs);
    await expect.poll(() => observe(guest)).toMatchObject({ phase: 'placeTile' });
    await guest.evaluate(async path => {
      const { useGameStore } = await import(path);
      useGameStore.getState().startPreview(-1, 0);
    }, storeModule);
    await expect(guest.getByRole('button', { name: 'Разместить', exact: true })).toBeEnabled();
    const project = () => guest.evaluate(async () => (await import('/tests/e2e/fixtures.ts')).projectBoardTile(1, 0));
    await expect.poll(project).not.toBeNull();
    const before = await project();
    const screenshot = name => guest.screenshot({
      path: testInfo.outputPath(name),
      style: 'button[aria-label="Game Debugger"] { visibility: hidden }',
    });
    await screenshot('toast.png');
    if (isMobile) await action.tap();
    else await action.press('Enter');
    await expect(action).toHaveCount(0);
    await expect.poll(async () => {
      const after = await project();
      return after && Math.abs(after.x) < Math.abs(before.x) && Math.abs(after.x) < 0.7 &&
        after.position.some((value, index) => Math.abs(value - before.position[index]) > 1);
    }).toBe(true);
    await expect(guest.getByRole('button', { name: 'Разместить', exact: true })).toBeEnabled();
    expect(await guest.evaluate(async path => {
      const { useGameStore } = await import(path);
      const { previewTile, tileInspection } = useGameStore.getState();
      return [previewTile?.x, previewTile?.y, tileInspection?.tileKey];
    }, storeModule)).toEqual([-1, 0, '1,0']);
    await screenshot('tile.png');
  } finally {
    await peer.close();
  }
});

test('аббаты в сетевой партии: отзыв последним ходом и восстановление результата', async ({ page, browser, viewport, isMobile, hasTouch }) => {
  const peer = await browser.newContext({ viewport, isMobile, hasTouch, locale: 'ru-RU' });
  try {
    const guest = await peer.newPage();
    const selectAbbot = async (target, featureId) => {
      const abbot = target.getByRole('button', { name: 'Аббаты ×1', exact: true });
      await expect(abbot).toHaveText('×1');
      if (featureId === 'garden') {
        await expect(target.getByRole('button', { name: 'Миплы ×7', exact: true })).toHaveAttribute('aria-pressed', 'true');
      } else {
        await abbot.click();
      }
      await target.evaluate(async ({ path, featureId }) => {
        const { useGameStore } = await import(path);
        useGameStore.getState().selectUnitAction({ type: 'placeUnit', unitType: 'abbot', featureId }, { x: 50, y: 50 });
      }, { path: storeModule, featureId });
      await expect(abbot).toHaveAttribute('aria-pressed', 'true');
      await confirm(target, true);
    };

    await startNetworkPair(page, guest, { abbots: true });
    for (const target of [page, guest]) await expect(target.getByTitle('Запас юнитов')).toHaveText(['8', '8']);
    await choose(page, 0, 1);
    await selectAbbot(page, 'garden');
    await expect.poll(() => observe(guest)).toMatchObject({ phase: 'placeTile', drawn: 'tile_FFFF-M', availableMeeples: 1 });
    await expect(guest.getByTitle('Запас юнитов')).toHaveText(['7', '8']);
    await choose(guest, 0, 2);
    await selectAbbot(guest, 'monastery');
    await expect.poll(() => observe(page)).toMatchObject({ phase: 'placeTile', drawn: 'tile_FFFF-M', availableMeeples: 2 });
    await expect(page.getByTitle('Запас юнитов')).toHaveText(['7', '7']);
    await choose(page, -1, 1);
    await expect(page.getByRole('button', { name: 'Аббаты ×0, доступен отзыв', exact: true })).toBeEnabled();
    await page.evaluate(async path => {
      const { useGameStore } = await import(path);
      const state = useGameStore.getState();
      const recall = state.unitActionDraft.actions.find(action => action.type === 'recallUnit');
      state.selectUnitAction(recall);
    }, storeModule);
    await page.getByRole('button', { name: 'Вернуть · +4', exact: true }).click();
    await expect.poll(() => observe(guest)).toMatchObject({ phase: 'endTurn', ghosts: 2, availableMeeples: 0 });
    await guest.reload();
    await guest.getByRole('button', { name: /Продолжить/ }).click();

    const expected = {
      phase: 'gameOver', board: ['-1,1', '0,0', '0,1', '0,2'], ghosts: 0, availableMeeples: 0,
      players: [{ score: 4, pointsByCategory: { garden: 4, monastery: 0 } },
        { score: 3, pointsByCategory: { garden: 0, monastery: 3 } }],
    };
    for (const target of [page, guest]) {
      await expect.poll(() => observe(target)).toMatchObject(expected);
      await expect(target.getByRole('table', { name: 'Очки по категориям' }).getByText('Сады', { exact: true })).toBeVisible();
      await target.getByRole('button', { name: 'Выйти в лобби' }).click();
      await target.getByRole('dialog', { name: 'Выйти в лобби?' }).getByRole('button', { name: 'Выйти', exact: true }).click();
    }
    await page.reload();
    await guest.getByRole('button', { name: 'Локальная игра', exact: true }).click();
    await expect(guest.getByRole('checkbox', { name: 'Аббаты и сады', exact: true })).not.toBeChecked();
    await startNetworkPair(page, guest, { rememberedAbbots: true });
    for (const target of [page, guest]) {
      await expect(target.getByTitle('Запас юнитов')).toHaveText(['7', '7']);
      expect(await observe(target)).toMatchObject({ board: ['0,0'], ghosts: 0, animations: 0,
        players: [{ score: 0, meepleReserve: 7 }, { score: 0, meepleReserve: 7 }] });
    }
  } finally {
    await peer.close();
  }
});

test('сетевая партия: реакция в чужой ход видна обоим игрокам', async ({ page, browser, viewport, isMobile, hasTouch }) => {
  await trackWebGL(page);
  const peer = await browser.newContext({ viewport, isMobile, hasTouch, locale: 'ru-RU' });
  try {
    const guest = await peer.newPage();
    const first = await startNetworkPair(page, guest);
    const picker = guest.getByRole('button', { name: 'Реакции', exact: true });
    await picker.click();
    const choices = guest.getByRole('group', { name: 'Выберите реакцию' });
    await expect(choices.getByRole('button')).toHaveCount(8);
    await guest.keyboard.press('Escape');
    await expect(choices).toHaveCount(0);
    await expect(picker).toBeFocused();
    await picker.click();
    await guest.mouse.click(2, 2);
    await expect(choices).toHaveCount(0);
    await picker.click();
    await guest.getByRole('button', { name: 'Браво' }).click();
    await expect(picker).toBeDisabled();
    for (const client of [guest, page]) {
      const face = client.locator('button[aria-label^="Статистика"] [role="img"]').filter({ hasText: '👏' });
      await expect(face).toBeVisible();
    }
    await expect(picker).toBeEnabled({ timeout: 5000 });
    await expect(page.getByText('👏', { exact: true })).toHaveCount(0);
    await expect.poll(() => observe(page)).toEqual(first);
  } finally {
    await peer.close();
  }
});

test('реакция в чужой ход: пять игроков и изоляция комнат', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Сценарий проверяет четыре размера в одном контексте');
  const sockets = [];
  const capture = new URL('../../../../node_modules/.cache/fiefdom-reactions/', import.meta.url);
  const picker = page.getByRole('button', { name: 'Реакции', exact: true });
  const reactions = page.locator('button[aria-label^="Статистика"] [role="img"]');
  const once = (socket, name) => new Promise(resolve => socket.once(name, resolve));
  async function connect() {
    const socket = io('http://127.0.0.1:3017', { auth: { protocolVersion: PROTOCOL_VERSION }, forceNew: true });
    sockets.push(socket);
    await once(socket, 'connect');
    return socket;
  }
  async function join(roomId, name) {
    const socket = await connect();
    const joined = once(socket, 'lobby:room-joined');
    socket.emit('lobby:join-room', { roomId, playerName: name });
    await joined;
    socket.emit('lobby:set-ready', true);
    return socket;
  }
  try {
    await page.goto('/');
    await page.getByRole('button', { name: 'Сетевая игра', exact: true }).click();
    await page.getByRole('button', { name: 'Создать комнату', exact: true }).click();
    await page.getByRole('button', { name: 'Создать', exact: true }).click();
    await expect(page.locator('[data-screen=waiting]')).toBeVisible();
    await expect(picker).toHaveCount(0);
    const { roomId, roomSettings } = await page.evaluate(async path => {
      const { roomId, roomSettings } = (await import(path)).useGameStore.getState();
      return { roomId, roomSettings };
    }, storeModule);
    const peers = [];
    for (const name of ['Анна', 'Борис', 'Вера', 'Глеб']) peers.push(await join(roomId, name));
    const otherHost = await connect();
    const otherCreated = once(otherHost, 'lobby:room-created');
    otherHost.emit('lobby:create-room', {
      playerName: 'Другая комната',
      settings: { ...roomSettings, isPrivate: true, maxPlayers: 2 },
    });
    const other = await otherCreated;
    await join(other.roomId, 'Другой игрок');
    otherHost.emit('lobby:set-ready', true);
    const otherStarted = once(otherHost, 'game:started');
    otherHost.emit('lobby:start-game');
    await otherStarted;
    const leaks = [];
    otherHost.on('game:reaction', event => leaks.push(event));
    await page.getByRole('button', { name: 'Готов', exact: true }).click();
    await page.getByRole('button', { name: 'Начать игру', exact: true }).click();
    await expect(hudPlayer(page, 4)).toBeVisible();
    const first = await observe(page);
    const initialActive = page.locator('button[aria-current="step"]');
    await expect(initialActive).toHaveCount(1);

    for (const [width, height] of [[360, 800], [412, 915], [844, 390], [1280, 800]]) {
      await page.setViewportSize({ width, height });
      await picker.click();
      const menu = page.getByRole('group', { name: 'Выберите реакцию' });
      const touchesOccluder = await menu.evaluate(element => {
        const area = element.getBoundingClientRect();
        return [...document.querySelectorAll('[data-camera-occluder], [data-camera-occluder-child], [role="alert"]')]
          .filter(other => !other.contains(element))
          .some(other => {
            const rect = other.getBoundingClientRect();
            return area.left < rect.right && area.right > rect.left && area.top < rect.bottom && area.bottom > rect.top;
          });
      });
      expect(touchesOccluder).toBe(false);
      if (width === 844) {
        await page.keyboard.press('Escape');
        await choose(page, 1, 0);
        await picker.click();
        await expect(page.locator('[data-step="unit"]')).toBeVisible();
      }
      await page.getByRole('button', { name: 'Браво' }).click();
      await expect(reactions).toHaveCount(1);
      if (width === 360) await new Promise(resolve => setTimeout(resolve, 900));
      for (const [index, face] of ['👍', '😂', '🤔', '❤️'].entries()) peers[index].emit('game:reaction', face);
      const ownEcho = once(otherHost, 'game:reaction');
      otherHost.emit('game:reaction', '😡');
      expect(await ownEcho).toMatchObject({ roomId: other.roomId, face: '😡' });
      await expect(reactions).toHaveCount(5);
      await expect(page.getByText('😡', { exact: true })).toHaveCount(0);
      await page.screenshot({
        path: fileURLToPath(new URL(`hud-${width}x${height}.png`, capture)),
        animations: 'disabled',
      });
      if (width === 360) {
        await expect(page.getByText('👏', { exact: true })).toHaveCount(0, { timeout: 5000 });
        await expect(reactions).toHaveCount(4);
      }
      if (width === 844) {
        await confirm(page, false);
        await expect.poll(async () => (await observe(page)).active).not.toBe(first.active);
      }
      await expect(reactions).toHaveCount(0, { timeout: 5000 });
      await expect(picker).toBeEnabled();
      await expect(page.getByTitle('Остаток времени на партию')).toHaveCount(5);
    }

    expect(leaks).toHaveLength(4);
    expect(leaks.every(event => event.roomId === other.roomId)).toBe(true);
    await hudPlayer(page, 1).click();
    await expect(page.getByRole('dialog')).toBeVisible();
  } finally {
    sockets.forEach(socket => socket.disconnect());
  }
});

test('сетевая партия: отдельные контексты, приватная рука и переподключение до и после принятия', async ({ page, browser, viewport, isMobile, hasTouch }) => {
  await trackWebGL(page);
  const peer = await browser.newContext({ viewport, isMobile, hasTouch, locale: 'ru-RU' });
  try {
    const guest = await peer.newPage();
    const first = await startNetworkPair(page, guest);
    const connection = () => page.evaluate(async path => {
      const socket = (await import(path)).getSocket();
      return { connected: socket.connected, id: socket.id };
    }, socketModule);
    const originalConnection = await connection();
    const hand = page.locator('[data-thumbnail=instance] img');
    await expect(hand).toHaveAttribute('src', /^blob:/);
    const thumbnailUrl = await hand.getAttribute('src');
    if (await loseBoard(page)) {
      await expect.poll(async () => (await logs(page)).map(({ event }) => event)).toContain('board-recovered');
      expect(await connection()).toEqual(originalConnection);
      expect(await observe(page)).toEqual(first);
      await expect(hand).toHaveAttribute('src', thumbnailUrl);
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
    await expect.poll(() => observe(page)).toMatchObject({ phase: 'placeTile', previews: false, board: ['0,0'] });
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
    expect(second.players[0].meepleReserve).toBe(6);
    expect((await observe(page)).drawn).toBeUndefined();
    await expect(hudPlayer(guest, 0).getByTitle('Запас юнитов')).toHaveText('6');
    await expect(hudPlayer(guest, 1)).toHaveAttribute('aria-current', 'step');
    await expect(hudPlayer(guest, 1).getByTitle('Остаток времени на партию')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Разместить', exact: true })).toHaveCount(0);

    await choose(guest, -1, 0);
    await confirm(guest, false);
    await expect.poll(() => observe(page)).toMatchObject({
      board: ['-1,0', '0,0', '1,0'], clock: null, ghosts: 1, availableMeeples: 0,
      players: [{ score: 3, meepleReserve: 7 }, { score: 0, meepleReserve: 7 }],
    });
    await page.reload();
    await page.getByRole('button', { name: /Продолжить/ }).click();
    await expect.poll(() => observe(page)).toMatchObject({
      board: ['-1,0', '0,0', '1,0'], ghosts: 0, animations: 0, availableMeeples: 0, reconnecting: false,
      players: [{ score: 3, meepleReserve: 7 }, { score: 0, meepleReserve: 7 }],
    });
    expect(await markerState(page)).toEqual({ marks: 2, starts: [] });
    await expect.poll(() => observe(page)).toMatchObject({ phase: 'placeTile', drawn: 'tile_FFFF-M' });
    await choose(page, 2, 0, 'monastery');
    await guest.evaluate(async ({ path, socketPath }) => {
      const { useGameStore } = await import(path);
      const { getSocket } = await import(socketPath);
      const socket = getSocket();
      const emit = socket.emitWithAck;
      socket.emitWithAck = async function (...args) {
        const result = await emit.apply(this, args);
        if (args[0] === 'lobby:reconnect' && result.ok) {
          window.finalReconnect = result.snapshot.gameState.phase;
          socket.emitWithAck = emit;
        }
        return result;
      };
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
        players: [{ score: 5, meepleReserve: 7, pointsByCategory: { road: 3, monastery: 2 } }, { score: 0 }],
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
        players: state.players.map(({ score, inventory }) => ({ score, meepleReserve: inventory.meeple.available })),
      };
      const board = window.testGL.board;
      const extension = board?.getExtension('WEBGL_lose_context');
      if (extension) {
        window.cityContextLost = true;
        board.canvas.addEventListener('webglcontextlost', () => {
          setTimeout(() => extension.restoreContext(), 300);
        }, { once: true });
        extension.loseContext();
      }
      unsubscribe();
    });
  }, storeModule);
  // Город занят, а фермеры выключены. Размещение сразу принимает ход.
  await choose(page, 1, 1);
  await expect.poll(() => page.evaluate(() => window.regionsPlayedTogether)).toEqual({
    phase: 'endTurn', animations: ['city', 'monastery', 'monastery'], ghosts: 3,
    players: [{ score: 13, meepleReserve: 7 }, { score: 9, meepleReserve: 7 }],
  });
  await expect.poll(() => observe(page)).toMatchObject({
    phase: 'gameOver', ghosts: 0, players: [
      { pointsByCategory: { city: 4, monastery: 9 } },
      { pointsByCategory: { monastery: 9 } },
    ],
  });
  if (await page.evaluate(() => window.cityContextLost)) {
    await expect.poll(async () => (await logs(page)).map(({ event }) => event)).toContain('board-recovered');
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
  const network = page.getByRole('button', { name: 'Сетевая игра', exact: true });
  await expect(network).toBeEnabled();
  await expect(page.getByText('Подключено', { exact: true })).toHaveCount(0);
  await page.evaluate(async ({ path, previousVersion }) => {
    const { getSocket } = await import(path);
    const socket = getSocket();
    socket.disconnect();
    socket.auth = { protocolVersion: previousVersion };
    socket.connect();
  }, { path: socketModule, previousVersion: PROTOCOL_VERSION - 1 });
  await expect.poll(() => page.evaluate(async ({ path, socketPath }) => {
    const { getSocket } = await import(socketPath);
    const { useGameStore } = await import(path);
    const socket = getSocket();
    return { connected: socket.connected, retries: socket.active, error: useGameStore.getState().connectionError };
  }, { path: storeModule, socketPath: socketModule })).toMatchObject({
    connected: false, retries: false, error: 'protocol.PROTOCOL_MISMATCH',
  });
  await expect(network).toBeDisabled();
  await expect(network.getByText('Версии игры и сервера несовместимы. Обновите игру', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Локальная игра', exact: true })).toBeEnabled();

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
