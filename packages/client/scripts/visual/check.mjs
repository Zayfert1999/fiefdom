/** Браузерная проверка интерфейса, миниатюр, звука, камеры, рендера и Geometry Lab. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'vite';

const client = fileURLToPath(new URL('../../', import.meta.url));
const software = process.argv.includes('--software');
const ui = process.argv.includes('--ui');
const cameraOnly = process.argv.includes('--camera');
const abbotsOnly = process.argv.includes('--abbots');
const effectsOnly = process.argv.includes('--effects');
const effectsBench = process.argv.includes('--effects-bench');
const sandboxOnly = process.argv.includes('--sandbox');
const compilerWarning = (issue) => /THREE\.WebGLProgram: Program Info Log:.*warning X3595:/.test(issue);
const simulatedContextLoss = (issue) => issue.startsWith('[renderer/board-context-lost]');
const output = join(client, effectsBench ? 'visual-effects-benchmark.turbo'
  : effectsOnly ? (software ? 'visual-effects-software-results.turbo' : 'visual-effects-results.turbo')
  : sandboxOnly ? 'visual-sandbox-results.turbo'
  : ui ? 'ui-results.turbo' : software ? 'visual-software-results.turbo' : 'visual-results.turbo');
const reportPath = join(output, 'report.json');
const views = ['city', 'monastery', 'signpost', 'well', 'board', 'wide'];
const viewports = [
  { name: 'desktop', width: 1280, height: 800, dpr: 1.5, shadowSize: 2048 },
  { name: 'mobile', width: 390, height: 844, dpr: 1.25, shadowSize: 1024 },
];

async function chromiumPath() {
  if (process.env.VISUAL_BROWSER) return resolve(process.env.VISUAL_BROWSER);
  const candidates = [
    ...[process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]
      .filter(Boolean).flatMap((base) => [
        join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      ]),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    ...(process.env.PATH ?? '').split(delimiter).filter(Boolean).flatMap((dir) =>
      ['chromium', 'chromium-browser', 'google-chrome', 'microsoft-edge'].map((name) => join(dir, name))),
  ];
  for (const path of candidates) {
    try {
      await access(path, constants.X_OK);
      return path;
    } catch {
      // Пробуем следующую установленную версию браузера.
    }
  }
  throw new Error('Chromium browser missing. Set VISUAL_BROWSER to Chrome or Edge.');
}

async function waitFor(check, description) {
  const deadline = Date.now() + 25_000;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await delay(100);
  }
  throw new Error(`Timed out: ${description}`);
}

async function connect(debuggerUrl, issues) {
  const socket = new WebSocket(debuggerUrl);
  await new Promise((done, fail) => {
    socket.addEventListener('open', done, { once: true });
    socket.addEventListener('error', fail, { once: true });
  });
  let id = 0;
  const pending = new Map();
  socket.addEventListener('close', () => {
    for (const finish of pending.values()) finish({ error: { message: 'DevTools closed' } });
  });
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) pending.get(message.id)?.(message);
    if (message.method === 'Runtime.exceptionThrown') {
      const details = message.params.exceptionDetails;
      issues.push(details.exception?.description ?? details.text);
    }
    if (message.method === 'Runtime.consoleAPICalled') {
      const { type, args } = message.params;
      const detail = args.map((arg) => arg.value ?? arg.description).join(' ');
      if (type === 'error' || (type === 'warning' && /webgl|shader|HTML5 Audio pool exhausted/i.test(detail))) {
        issues.push(detail);
      }
    }
  });

  const call = (method, params = {}) => new Promise((done, fail) => {
    const request = ++id;
    const timer = setTimeout(() => {
      pending.delete(request);
      fail(new Error(`DevTools timed out: ${method}`));
    }, 60_000);
    pending.set(request, (message) => {
      pending.delete(request);
      clearTimeout(timer);
      if (message.error) fail(new Error(message.error.message));
      else done(message.result);
    });
    socket.send(JSON.stringify({ id: request, method, params }));
  });

  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await call('Runtime.evaluate', {
      expression, awaitPromise: true, returnByValue: true,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };

  return { call, evaluate, close: () => socket.close() };
}

const issues = [];
const captures = [];
const browserPath = await chromiumPath();
const tempRoot = resolve(tmpdir());
const profileDir = await mkdtemp(join(tempRoot, 'fiefdom-visual-'));
let server;
let browser;
let devtools;
let backend;

async function checkBrowser() {
  const testPort = process.env.UI_TEST_PORT ?? (ui ? '31651' : '31652');
  // Полный визуальный проход открывает Geometry Lab через меню приложения,
  // которое подключается к серверу. Изолируем его так же, как UI-проверку.
  const needsBackend = ui || (!cameraOnly && !effectsBench);
  if (needsBackend) process.env.VITE_SERVER_URL = 'http://127.0.0.1:' + testPort;
  await mkdir(output, { recursive: true });
  server = await createServer({ root: client, base: '/', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  if (needsBackend) {
    // Собственный процесс исключает подключение к игровой сессии разработчика.
    backend = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
      cwd: join(client, '../server'), windowsHide: true, stdio: ['ignore', 'ignore', 'inherit'],
      env: { ...process.env, PORT: testPort, CORS_ORIGINS: origin },
    });
    await waitFor(async () => {
      if (backend.exitCode !== null) throw new Error('Не удалось запустить тестовый сервер');
      return fetch(process.env.VITE_SERVER_URL).then(() => true, () => false);
    }, 'запуск сервера');
  }
  let browserError;
  browser = spawn(browserPath, [
    '--headless=new', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-renderer-backgrounding',
    '--remote-debugging-port=0', `--user-data-dir=${profileDir}`,
    '--enable-unsafe-swiftshader', ...(software ? ['--use-angle=swiftshader'] : []),
    ...(typeof process.getuid === 'function' && process.getuid() === 0 ? ['--no-sandbox'] : []),
    'about:blank',
  ], { stdio: 'ignore', windowsHide: true });
  browser.once('error', (error) => { browserError = error; });

  const port = await waitFor(async () => {
    if (browserError) throw browserError;
    // В Windows стартовый msedge.exe может завершиться успешно сразу
    // после передачи аргументов процессу браузера, до готовности DevTools.
    if (browser.exitCode !== null && (process.platform !== 'win32' || browser.exitCode !== 0)) {
      throw new Error(`Chromium exited with ${browser.exitCode}`);
    }
    try {
      return (await readFile(join(profileDir, 'DevToolsActivePort'), 'utf8')).trim().split(/\r?\n/)[0];
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }, 'Chromium DevTools port');

  const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(5000) });
  const page = (await response.json()).find((item) => item.type === 'page');
  devtools = await connect(page.webSocketDebuggerUrl, issues);
  const { call, evaluate } = devtools;
  await call('Runtime.enable');
  await call('Page.enable');
  // Существующие сценарии используют русские подписи в локаторах.
  const localeScript = "Object.defineProperty(navigator, 'languages', { get: () => ['ru-RU'] })";
  await call('Page.addScriptToEvaluateOnNewDocument', { source: localeScript });

  if (ui) {
    const { checkGameUI } = await import('./game-ui.mjs');
    const endpoint = 'http://127.0.0.1:' + port + '/json/';
    const browserInfo = await (await fetch(endpoint + 'version')).json();
    const control = await connect(browserInfo.webSocketDebuggerUrl, issues);
    try {
      // У второго клиента отдельное хранилище имени и сессии.
      const { browserContextId } = await control.call('Target.createBrowserContext');
      const { targetId } = await control.call('Target.createTarget', { url: 'about:blank', browserContextId });
      const targets = await (await fetch(endpoint + 'list')).json();
      const peer = await connect(targets.find(target => target.id === targetId).webSocketDebuggerUrl, issues);
      try {
        await peer.call('Runtime.enable');
        await peer.call('Page.addScriptToEvaluateOnNewDocument', { source: localeScript });
        await checkGameUI({ origin, call, evaluate, waitFor, peer });
      } finally {
        peer.close();
        await control.call('Target.disposeBrowserContext', { browserContextId });
      }
    } finally {
      control.close();
    }
    assert.deepEqual(issues, [], 'Ошибки браузера');
    return;
  }

  if (sandboxOnly) {
    await checkSandbox({ call, evaluate, origin });
    return;
  }

  async function capture(name, view, scoreMs) {
    const state = await evaluate(`window.visualCheck.frame(${JSON.stringify(view)}, ${scoreMs ?? 'null'})`);
    assert.equal(state.tiles, 58);
    assert.equal(state.markers, 2);
    assert.equal(state.groundedMarkers, state.markers);
    assert.ok(state.shields > 0 && state.calls > 0 && state.triangles > 0);
    const { data } = await call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(output, `${name}.png`), Buffer.from(data, 'base64'));
    captures.push({ name, ...state });
    return state;
  }

  const deckButton = 'button[title^="Посмотреть колоду"]';
  async function openScene(viewport) {
    await call('Emulation.setDeviceMetricsOverride', {
      width: viewport.width, height: viewport.height, deviceScaleFactor: viewport.dpr, mobile: false,
    });
    await call('Emulation.setTouchEmulationEnabled', { enabled: false });
    if (viewport.name === 'mobile') await call('Emulation.setTouchEmulationEnabled', { enabled: true });
    await call('Page.navigate', { url: 'about:blank' });
    await call('Page.navigate', { url: origin + '/scripts/visual/scene.html' });
    await waitFor(() => evaluate('window.visualCheck?.ready()'), 'game board renderer');
    await waitFor(() => evaluate('window.visualCheck.inspect().monasteryReady'), 'monastery GLB with structure shader');
    await waitFor(() => evaluate(`(() => {
      const { triangles, sharedGeometry, separateMaterials } = window.visualCheck.meepleMeshes();
      return triangles.length === 2 && triangles.every(count => count === 380) && sharedGeometry && separateMaterials;
    })()`), 'shared meeple GLB and separate materials');
    await waitFor(() => evaluate('window.visualCheck.inspect().thumbnails.some(tile => tile.source === "instance" && tile.ready)'), 'hand thumbnail');
  }

  if (effectsBench) {
    await openScene({ name: 'desktop', width: 960, height: 600, dpr: 1 });
    const profiles = [
      ['baseline', { field: false, flat: 0, models: false }],
      ['shading', {}],
      ['performance-half', { quality: 'Performance' }],
      ['medium-half', { quality: 'Medium' }],
      ['medium-full', { quality: 'Medium', halfRes: false }],
      ['high-half', { quality: 'High' }],
    ];
    for (const scenario of ['tile', 'start', 'middle', 'deck', 'city', 'fields', 'motion', 'final']) {
      let directTextures;
      for (const [profile, settings] of profiles) {
        await evaluate('window.visualCheck.setEffects({})');
        const scene = await evaluate(`window.visualCheck.prepareEffectScene(${JSON.stringify(scenario)})`);
        const firstFrame = await evaluate(`window.visualCheck.setEffects(${JSON.stringify(settings)})`);
        const stats = await evaluate(`window.visualCheck.sampleEffects(${JSON.stringify(scenario)})`);
        if (!settings.quality) directTextures = stats.textures;
        else assert.ok(stats.textures > directTextures, `N8AO должен оставаться активным (${scenario} · ${profile})`);
        const renderTargetMiB = settings.quality ? (
          stats.bufferWidth * stats.bufferHeight * (20 + 12 * stats.samples) +
          (settings.halfRes === false
            ? stats.bufferWidth * stats.bufferHeight * 16
            : Math.floor(stats.bufferWidth / 2) * Math.floor(stats.bufferHeight / 2) * 32)
        ) / 2 ** 20 : 0;
        captures.push({ ...stats, scenario, profile, ...scene, firstSubmitMs: firstFrame.firstSubmitMs,
          activationMs: firstFrame.activationMs, renderTargetMiB });
      }
      console.log(`Профилирование: ${scenario} · ${captures.at(-1).renderer}`);
      await writeFile(reportPath, JSON.stringify({ software, captures, issues }, null, 2));
    }
    captures.push({ name: 'thumbnails', profile: 'shading', ...await evaluate('window.visualCheck.measureThumbnails()') });
    await openScene({ name: 'desktop', width: 960, height: 600, dpr: 1 });
    const thumbnailsBaseline = await evaluate(`(async () => {
      const { RENDER_PARAMS } = await import('/src/renderer3d/config/renderParams.ts');
      RENDER_PARAMS.fieldShading.heightGradient.enabled = false;
      RENDER_PARAMS.fieldShading.flatShadingStrength = 0;
      RENDER_PARAMS.modelGradient.enabled = false;
      return window.visualCheck.measureThumbnails();
    })()`);
    captures.push({ name: 'thumbnails', profile: 'baseline', ...thumbnailsBaseline });
    assert.deepEqual(issues.filter(issue => !compilerWarning(issue)), [], 'Ошибки браузера');
    return;
  }

  if (effectsOnly) {
    for (const viewport of viewports) {
      await openScene(viewport);
      await evaluate('window.visualCheck.frame("city")');
      if (viewport.name === 'desktop') {
        const device = await evaluate(`(async () => {
          const { updateDeviceSettings } = await import('/src/state/graphicsSettings.ts');
          const direct = await window.visualCheck.setEffects();
          updateDeviceSettings({ ambientOcclusion: true });
          const enabled = await window.visualCheck.setEffects();
          updateDeviceSettings({ ambientOcclusion: false });
          const disabled = await window.visualCheck.setEffects();
          return { direct, enabled, disabled };
        })()`);
        assert.ok(device.enabled.textures > device.direct.textures, 'Настройка устройства включает AO на игровой доске');
        assert.equal(device.disabled.textures, device.direct.textures, 'Настройка устройства освобождает буферы AO');
      }
      const captureEffects = async (label, effects) => {
        const stats = await evaluate(`window.visualCheck.setEffects(${JSON.stringify(effects)})`);
        stats.shadowSize = await evaluate('window.visualCheck.inspect().shadowSize');
        const name = `${viewport.name}-${label}`;
        const { data } = await call('Page.captureScreenshot', { format: 'png' });
        await writeFile(join(output, `${name}.png`), Buffer.from(data, 'base64'));
        captures.push({ name, ...stats });
        return stats;
      };
      await captureEffects('before', { field: false, flat: 0, models: false });
      await captureEffects('field-height', { flat: 0, models: false });
      await captureEffects('field-hybrid', { models: false });
      const direct = await captureEffects('models', {});
      const quality = viewport.name === 'desktop' ? 'Medium' : 'Performance';
      const enabled = await captureEffects('ao-and-shadows', { quality });
      assert.ok(enabled.textures > direct.textures, 'N8AO должен выделить собственные буферы');
      assert.equal(enabled.shadowSize, viewport.shadowSize);
      assert.equal((await captureEffects('ao-only', { quality, shadows: false })).shadowSize, 0);
      await captureEffects('no-ao-no-shadows', { shadows: false });
      await captureEffects('ao-mask', { quality, mask: true });
      const disabled = await captureEffects('ao-disabled', {});
      assert.equal(disabled.textures, direct.textures, 'Буферы AO должны освободиться');
      await evaluate('document.querySelector(\'button[aria-label="Тактический вид"]\').click()');
      const top = await evaluate('window.visualCheck.cameraFrame(0.45)');
      assert.ok(top.pitch > 88, 'Включён тактический режим');
      await captureEffects('top-before', { field: false, flat: 0, models: false });
      await captureEffects('top-models', {});
      await captureEffects('top-ao', { quality });
      const resize = viewport.name === 'mobile' ? { width: 844, height: 390 } : { width: 1053, height: 701 };
      await call('Emulation.setDeviceMetricsOverride', { ...resize, deviceScaleFactor: viewport.dpr, mobile: false });
      await waitFor(() => evaluate(`window.innerWidth === ${resize.width}`), 'новый размер viewport');
      const resized = await captureEffects('ao-resize', { quality });
      assert.notEqual(resized.bufferWidth, enabled.bufferWidth);
      if (viewport.name === 'desktop') {
        await evaluate('window.visualCheck.recoverEffectsContext()');
        const restored = await captureEffects('ao-restored', { quality });
        assert.equal(restored.lost, false);
        assert.equal(restored.textures, resized.textures);
        await evaluate('document.querySelector(\'button[aria-label="Тактический вид"]\').click()');
        await evaluate('window.visualCheck.cameraFrame(0.45)');
        await evaluate('window.visualCheck.frame("monastery")');
        await captureEffects('monastery-before', { field: false, flat: 0, models: false });
        await captureEffects('monastery-fields', { models: false });
        await captureEffects('monastery-models', {});
        await captureEffects('monastery-ao', { quality });
        await evaluate('window.visualCheck.startPreview()');
        const preview = await evaluate('window.visualCheck.frame("city")');
        assert.ok(preview.preview, 'Предпросмотр тайла расположен на доске при AO');
        await captureEffects('ao-preview', { quality });
        await evaluate('window.visualCheck.cancelPreview()');
        const placement = await evaluate('window.visualCheck.checkMonasteryPreviewAndPlacement()');
        assert.ok(placement.preview && placement.placement, 'Монастырь использует общую геометрию при примерке и установке');
        await evaluate('window.visualCheck.frame("city", 650)');
        await captureEffects('ao-city-completion', { quality });
        await evaluate('window.visualCheck.frame("city")');
        const road = await evaluate('window.visualCheck.roadFrame("active", 480)');
        assert.ok(road.counts.waves && road.counts.paving);
        await captureEffects('ao-road-completion', { quality });
        const monastery = await evaluate('window.visualCheck.monasteryFrame(true, 450)');
        assert.ok(monastery.monasteryCells.length > 0);
        await captureEffects('ao-monastery-completion', { quality });
        const abbot = await evaluate('window.visualCheck.startAbbotSelection("garden")');
        assert.ok(abbot.aligned && abbot.abbot && abbot.overlay, 'Спот аббата доступен при N8AO');
        await captureEffects('ao-abbot-spot', { quality });
        const { x, y } = abbot.pointer;
        await call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
        await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
        await waitFor(() => evaluate(`window.visualCheck.hasSelectedAbbot(${JSON.stringify(abbot.key)})`), 'Выбор аббата при N8AO');
        const placed = await evaluate(`window.visualCheck.checkAbbotPlacement(${JSON.stringify(abbot.key)})`);
        assert.ok(placed.geometryRetained && placed.returning.opacity < 1);
        await evaluate('window.visualCheck.gardenCompletionFrame(false, 600)');
        await captureEffects('ao-garden-completion', { quality });
        const fallback = await evaluate(`window.visualCheck.checkEffectsFallback(${JSON.stringify(quality)})`);
        assert.equal(fallback.enabled.textures, fallback.direct.textures, 'Недоступный N8AO оставляет прямой рендер');
        assert.ok(fallback.enabled.calls > 0);
        const visits = await evaluate(`window.visualCheck.checkEffectsBoardLifecycle(${JSON.stringify(quality)})`);
        assert.ok(visits.every(visit => visit.released), 'Три закрытых холста должны освободить WebGL-контексты');
        assert.deepEqual(visits[1], visits[2], 'Ресурсы AO должны оставаться стабильными при повторном входе');
        captures.push({ name: 'desktop-board-lifecycle', visits });
      }
    }
    // Проверяем настоящую панель Lab, включая независимость теней от профиля AO.
    await call('Emulation.setDeviceMetricsOverride', {
      width: 1280, height: 800, deviceScaleFactor: 1.5, mobile: false,
    });
    await call('Emulation.setTouchEmulationEnabled', { enabled: false });
    await call('Page.navigate', { url: origin });
    await waitFor(() => evaluate('document.querySelector("h1")?.textContent === "Fiefdom"'), 'главное меню');
    await evaluate('window.dispatchEvent(new KeyboardEvent("keydown", { key: "F2", bubbles: true }))');
    await waitFor(() => evaluate('document.querySelector("canvas")?.width > 300'), '3D-тайл песочницы');
    await evaluate(`(() => {
      const select = [...document.querySelectorAll('select')].find(item =>
        [...item.options].some(option => option.value === 'tile_FFRF-M#0'));
      if (select) {
        select.value = 'tile_FFRF-M#0';
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }
    })()`);
    const controls = 'document.querySelector(\'[data-param-group="visual-effects"]\')';
    await evaluate(`(() => {
      const shadows = document.querySelector('[data-param-group="sun-shadows"]');
      const aoGroup = document.querySelector('[data-param-group="ambient-occlusion"]');
      shadows.open = aoGroup.open = (${controls}).open = true;
      const find = text => [...shadows.querySelectorAll('label'), ...aoGroup.querySelectorAll('label')]
        .find(label => label.textContent.trim() === text).querySelector('input');
      find('Динамические тени').click();
      const ao = find('Разрешить N8AO в пресете');
      if (!ao.checked) ao.click();
      const device = find('AO на устройстве (включая игру)');
      if (!device.checked) device.click();
      const mask = find('Только маска AO');
      mask.click();
      if (!mask.checked) throw new Error('Маска AO не включилась');
    })()`);
    await delay(500);
    const sandboxShot = await call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(output, 'sandbox-visual-effects.png'), Buffer.from(sandboxShot.data, 'base64'));
    await evaluate(`[...${controls}.querySelectorAll('button')].find(button => button.textContent.includes('Восстановить')).click()`);
    assert.ok(await evaluate(`[...document.querySelectorAll('[data-param-group="sun-shadows"] label')].find(label =>
      label.textContent.trim() === 'Динамические тени').querySelector('input').checked`));
    assert.equal(issues.filter(simulatedContextLoss).length, 1, 'Ожидается одна тестовая потеря контекста');
    assert.deepEqual(issues.filter(issue => !compilerWarning(issue) && !simulatedContextLoss(issue)), [], 'Ошибки браузера');
    return;
  }

  async function checkAbbotFigures(viewport) {
    async function selectTarget({ x, y }) {
      if (viewport.name === 'mobile') {
        await call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
        await call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } else {
        await call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
        await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
      }
    }

    for (const [kind, color] of [['garden', 'ec3131'], ['monastery', '376dfa']]) {
      const abbot = await evaluate(`window.visualCheck.startAbbotSelection("${kind}")`);
      assert.ok(abbot.aligned && abbot.abbot && abbot.overlay, `${viewport.name} abbot on ${kind}`);
      const buttons = () => evaluate(`Array.from(document.querySelectorAll('[aria-label="Тип фигурки"] button'),
        button => [button.textContent, button.getAttribute('aria-pressed')])`);
      assert.deepEqual(await buttons(), [['×7', String(kind === 'garden')], ['×1', String(kind === 'monastery')]]);
      const shot = await call('Page.captureScreenshot', { format: 'png' });
      await writeFile(join(output, `${viewport.name}-abbot-${kind}.png`), Buffer.from(shot.data, 'base64'));
      await selectTarget(abbot.pointer);
      await waitFor(() => evaluate(`window.visualCheck.hasSelectedAbbot("${abbot.key}")`), `Выбор аббата на ${kind}`);
      assert.deepEqual(await buttons(), [['×7', 'false'], ['×1', 'true']]);
      const marker = await evaluate(`window.visualCheck.checkAbbotPlacement("${abbot.key}")`);
      assert.equal(marker.unitType, 'abbot');
      for (const phase of [marker.temporary, marker.placed, marker.returning]) {
        assert.ok(phase.geometry);
        assert.equal(phase.color, color);
        assert.ok(Math.hypot(...phase.anchor.map((coordinate, i) => coordinate - abbot.anchor[i])) < 0.0001);
      }
      assert.ok(marker.returning.opacity > 0 && marker.returning.opacity < 1 && marker.removed);
      assert.ok(marker.materialDisposed && marker.geometryRetained);
    }
    const recall = await evaluate('window.visualCheck.startAbbotRecall()');
    assert.ok(recall.pointer);
    const draft = () => evaluate('window.visualCheck.abbotDraft()');
    assert.equal((await draft()).unitType, 'meeple');
    assert.equal((await draft()).selected, null);
    const buttonByLabel = label => `[aria-label="${label}"]`;
    const typeButton = buttonByLabel('Аббаты ×0, доступен отзыв');
    assert.ok(await evaluate(`!document.querySelector(${JSON.stringify(typeButton)}).disabled`));
    for (const [width, height] of viewport.name === 'mobile' ? [[320, 640], [768, 390]] : [[1440, 900]]) {
      await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: viewport.dpr, mobile: false });
      await waitFor(() => evaluate(`window.innerWidth === ${width}`), 'ширина панели действий');
      const layout = await evaluate(`(() => {
        const group = document.querySelector('[aria-label="Тип фигурки"]');
        const panel = group.closest('section');
        const bounds = panel.getBoundingClientRect();
        return {
          panel: bounds.left >= 0 && bounds.right <= innerWidth,
          scroll: group.scrollWidth <= group.clientWidth,
          smallButtons: [...panel.querySelectorAll('button')].filter(button => {
            const rect = button.getBoundingClientRect();
            return rect.width < 44 || rect.height < 44;
          }).map(button => button.textContent.trim()),
          clippedLabels: [...group.querySelectorAll('button > span:not([aria-hidden])')]
            .filter(label => label.scrollWidth > label.clientWidth).map(label => label.textContent.trim()),
        };
      })()`);
      assert.deepEqual(layout, { panel: true, scroll: true, smallButtons: [], clippedLabels: [] }, `Панель действий ${width}×${height}`);
    }
    await call('Emulation.setDeviceMetricsOverride', {
      width: viewport.width, height: viewport.height, deviceScaleFactor: viewport.dpr, mobile: false,
    });
    await waitFor(() => evaluate(`window.innerWidth === ${viewport.width}`), 'возврат исходного размера');
    await evaluate('window.visualCheck.frame("monastery")');
    if (viewport.name === 'mobile') {
      for (const [type, selector] of [['abbot', typeButton], ['meeple', buttonByLabel('Миплы ×7')]]) {
        const center = await evaluate(`(() => {
          const rect = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
          return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
        })()`);
        await selectTarget(center);
        await waitFor(async () => (await draft()).unitType === type, `сенсорный выбор типа ${type}`);
      }
      const { x, y } = await evaluate(`window.visualCheck.abbotRecallPointer(${JSON.stringify(recall.key)}, ${JSON.stringify(recall.id)})`);
      await call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      await call('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 36, y }] });
      await call('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] });
      await call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      assert.equal((await draft()).selected, null);
      await evaluate('window.visualCheck.frame("monastery")');
    }
    const pointer = () => evaluate(`window.visualCheck.abbotRecallPointer(${JSON.stringify(recall.key)}, ${JSON.stringify(recall.id)})`);
    const clickConfirm = () => evaluate(`(() => {
      const button = [...document.querySelectorAll('button[data-game-action]')].find(button => button.textContent.trim() === 'Вернуть · +2');
      if (!button) return false;
      button.click();
      return true;
    })()`);
    await selectTarget(await pointer());
    await waitFor(async () => (await draft()).selected?.type === 'recallUnit', 'выбор аббата на доске');
    assert.equal((await draft()).unitType, 'abbot');
    await selectTarget(await pointer());
    await waitFor(async () => (await draft()).selected === null, 'повторное нажатие снимает выбор');
    await selectTarget(await pointer());
    await waitFor(() => evaluate(`[...document.querySelectorAll('button[data-game-action]')].some(button => button.textContent.trim() === 'Вернуть · +2')`), 'подтверждение отзыва');
    const screenshot = await call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(output, `${viewport.name}-abbot-recall.png`), Buffer.from(screenshot.data, 'base64'));
    assert.ok(await clickConfirm());
    const result = await evaluate(`window.visualCheck.abbotRecallResult(${JSON.stringify(recall.key)})`);
    assert.deepEqual(result, { garden: 2, reserve: 1, units: 0 });
    await evaluate('window.visualCheck.endAbbotRecall()');
    console.log(`Abbot figures passed: ${viewport.name}`);
  }

  async function checkUnitReserve(viewport) {
    const card = index => `document.querySelectorAll('button[aria-label^="Статистика ·"]')[${index}]`;
    const unitRows = () => evaluate(`Array.from(document.querySelectorAll('dialog[open] section:has(h4[id$="-units"]) dd'), el => el.textContent)`);
    const hudCounts = () => evaluate(`Array.from(document.querySelectorAll('[title="Запас юнитов"]'), el => el.textContent)`);
    const show = step => evaluate(`window.visualCheck.unitReserveFrame("${step}")`);
    await show('start');
    await evaluate(`${card(1)}.click()`);
    await waitFor(() => evaluate('!!document.querySelector("dialog[open]")'), 'карточка соперника');
    assert.deepEqual(await unitRows(), ['7 / 7', '1 / 1']);
    assert.equal(await evaluate('document.querySelector("dialog[open] h3 i").style.backgroundColor'), 'rgb(55, 109, 250)');
    assert.equal(await evaluate('document.querySelector("dialog[open] h3").textContent'), 'Александр-Максимилиан');
    await evaluate('document.querySelector(\'dialog[open] button[aria-label="Закрыть"]\').click()');
    await evaluate(`${card(0)}.click()`);
    await waitFor(() => evaluate('!!document.querySelector("dialog[open]")'), 'карточка текущего игрока');
    assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('dialog[open] section:has(h4[id$="-score"]) dt'), el => el.textContent)`),
      ['Города', 'Дороги', 'Монастыри', 'Сады', 'Итого']);
    assert.deepEqual(await hudCounts(), ['8', '8']);
    for (const [step, total, rows] of [
      ['meeple', '7', ['6 / 7', '1 / 1']],
      ['abbot', '6', ['6 / 7', '0 / 1']],
      ['recall', '6', ['6 / 7', '0 / 1']],
    ]) {
      await show(step);
      assert.deepEqual(await hudCounts(), [total, '8']);
      assert.deepEqual(await unitRows(), rows);
    }
    await waitFor(async () => (await hudCounts())[0] === '7', 'запас после исчезновения аббата');
    assert.deepEqual(await unitRows(), ['6 / 7', '1 / 1']);
    assert.equal(await evaluate(`document.querySelector('dialog[open] section:has(h4[id$="-score"]) dd:nth-of-type(4)').textContent`), '3');
    const screenshot = await call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(output, `${viewport.name}-abbot-inventory.png`), Buffer.from(screenshot.data, 'base64'));
    await evaluate('document.querySelector(\'dialog[open] button[aria-label="Закрыть"]\').click()');
    await evaluate('window.visualCheck.endAbbotRecall()');
  }

  async function checkGardenCompletion(viewport) {
    const frame = (recall, ms, active = true) => evaluate(`window.visualCheck.gardenCompletionFrame(${recall}, ${ms}, ${active})`);
    const center = await frame(false, 150);
    assert.deepEqual(center.cells, ['0,0']);
    const wave = await frame(false, 450);
    assert.equal(wave.cells.length, 9);
    assert.ok(wave.garden && wave.abbot === 1 && wave.neighboringMeeple);
    const completed = await call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(output, `${viewport.name}-garden-completion.png`), Buffer.from(completed.data, 'base64'));

    const accent = await frame(true, 180);
    assert.ok(accent.garden && accent.glow > 0 && accent.points === null);
    assert.deepEqual(accent.cells, []);
    assert.equal(accent.overlays, 0);
    const returning = await frame(true, 450);
    assert.ok(returning.garden && returning.abbot > 0 && returning.abbot < 1);
    assert.equal(returning.points, '+9');
    assert.deepEqual(returning.cells, []);
    const recalled = await call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(output, `${viewport.name}-garden-recall.png`), Buffer.from(recalled.data, 'base64'));
    assert.deepEqual(await frame(true, 1200, false),
      { cells: [], overlays: 0, garden: true, abbot: null, glow: null, neighboringMeeple: true, points: null });
    await evaluate('window.visualCheck.endAbbotRecall()');
  }

  if (!cameraOnly) {
    for (const viewport of viewports) {
      await openScene(viewport);
      await checkUnitReserve(viewport);
      await checkAbbotFigures(viewport);
      await checkGardenCompletion(viewport);
      if (viewport.name === 'desktop') {
        assert.deepEqual(await evaluate('window.visualCheck.checkAllGardenPreviews()'), { gardens: 8, failures: [] });
        await evaluate('window.visualCheck.endAbbotRecall()');
      }
    }
  }
  if (abbotsOnly) {
    assert.deepEqual(issues, [], 'Ошибки браузера');
    return;
  }

  const landscape = { name: 'landscape', width: 844, height: 390, dpr: 1.25 };
  for (const viewport of [...viewports, landscape]) {
    await openScene(viewport);
    assert.ok(await evaluate(`(() => {
      const group = document.querySelector('[role=group][aria-label=Камера]');
      const hud = document.querySelector('[aria-label="Меню партии"]');
      const background = getComputedStyle(hud).backgroundColor;
      return getComputedStyle(group).backgroundColor === 'rgba(0, 0, 0, 0)' &&
        [...group.querySelectorAll('button')].every(button => getComputedStyle(button).backgroundColor === background);
    })()`), 'Фон кнопок камеры ' + viewport.name);
    const initialDistance = await evaluate('window.visualCheck.cameraDistance()');
    assert.ok(initialDistance >= 519.99 && initialDistance <= 2600, 'Начальная дистанция ' + viewport.name + ' ' + initialDistance);
    const cameraMetrics = { width: viewport.width, height: viewport.height, deviceScaleFactor: viewport.dpr, mobile: false };
    await call('Emulation.setDeviceMetricsOverride', { ...cameraMetrics, width: Math.round(viewport.width * 0.8) });
    await waitFor(() => evaluate('window.innerWidth === ' + Math.round(viewport.width * 0.8)), 'camera viewport resize');
    assert.ok(Math.abs((await evaluate('window.visualCheck.cameraDistance()')) - initialDistance) < 1);
    await call('Emulation.setDeviceMetricsOverride', cameraMetrics);
    await waitFor(() => evaluate('window.innerWidth === ' + viewport.width), 'restore camera viewport');
    const cameraFrame = (seconds = 0) => evaluate("window.visualCheck.cameraFrame(" + seconds + ")");
    const toggleView = () => evaluate('document.querySelector(\'button[aria-label="Тактический вид"]\').click()');
    const overview = () => evaluate('document.querySelector(\'button[aria-label="Обзор всей карты"]\').click()');
    const near = (a, b) => assert.ok(Math.abs(a - b) < 0.02, a + " ≠ " + b);
    const key = async (value, code) => {
      for (const type of ['keyDown', 'keyUp']) await call('Input.dispatchKeyEvent', { type, key: value, code });
    };
    const initialPose = await cameraFrame();
    near(initialPose.fov, 35);
    await toggleView();
    const transition = await cameraFrame(0.2);
    assert.ok(transition.fov > 15 && transition.fov < 35);
    near(transition.distance, initialPose.distance);
    transition.target.forEach((value, i) => near(value, initialPose.target[i]));
    await toggleView();
    const reversed = await cameraFrame();
    near(reversed.fov, transition.fov);
    near((await cameraFrame(0.45)).fov, 35);
    await toggleView();
    const tactical = await cameraFrame(0.45);
    near(tactical.fov, 15);
    near(tactical.pitch, 89);
    near(tactical.distance, initialPose.distance);
    await overview();
    const mapPose = await cameraFrame(0.81);
    near(mapPose.fov, 15);
    const { data: tacticalImage } = await call("Page.captureScreenshot", { format: "png" });
    await writeFile(join(output, viewport.name + "-camera-tactical.png"), Buffer.from(tacticalImage, "base64"));
    await evaluate('window.visualCheck.cameraPhase("unitAction")');
    const meeple = await cameraFrame(0.41);
    assert.ok(meeple.distance < mapPose.distance);
    // Обычный клик по полю в фазе мипла не считается перемещением камеры.
    const clickX = Math.round(viewport.width * 0.5);
    const clickY = Math.round(viewport.height * 0.5);
    for (const type of ['mousePressed', 'mouseReleased']) {
      await call('Input.dispatchMouseEvent', { type, x: clickX, y: clickY, button: 'left', clickCount: 1 });
    }
    await evaluate('window.visualCheck.cameraPhase("endTurn")');
    const restored = await cameraFrame(0.41);
    near(restored.distance, mapPose.distance);
    await evaluate('window.visualCheck.cameraPhase("unitAction")');
    await cameraFrame(0.41);
    await key('=', 'Equal');
    const manual = await cameraFrame(2);
    await evaluate('window.visualCheck.cameraPhase("placeTile")');
    near((await cameraFrame(0.41)).distance, manual.distance);
    const pointerFov = viewport.name === 'desktop' ? 35 : 15;
    if (pointerFov === 35) await toggleView();
    near((await cameraFrame(0.46)).fov, pointerFov);
    await overview();
    const beforeZoom = await cameraFrame(0.81);
    const x = Math.round(viewport.width * 0.62);
    const y = Math.round(viewport.height * 0.52);
    const hit = await evaluate(`[0, -24, 24].map(offset => document.elementFromPoint(${x} + offset, ${y})?.tagName)`);
    assert.ok(hit.every(tag => tag === 'CANVAS'), 'Жест над Canvas ' + viewport.name + ' ' + hit);
    const groundPoint = () => evaluate('window.visualCheck.cameraGround(' + x + ',' + y + ')');
    const anchor = await groundPoint();
    if (viewport.name !== 'mobile') {
      await call('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: -120 });
    } else {
      const pinch = (type, half) => call('Input.dispatchTouchEvent', { type, touchPoints: half ?
        [{ x: x - half, y, id: 1 }, { x: x + half, y, id: 2 }] : [] });
      await call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x - 24, y, id: 1 }] });
      await pinch('touchStart', 24);
      for (let half = 27; half <= 48; half += 3) await pinch('touchMove', half);
      await pinch('touchEnd', 0);
    }
    const afterZoom = await cameraFrame(0.01);
    assert.ok(afterZoom.distance < beforeZoom.distance,
      'Ручной зум ' + viewport.name + ' ' + beforeZoom.distance + ' → ' + afterZoom.distance);
    const anchored = await groundPoint();
    const drift = Math.hypot(anchor[0] - anchored[0], anchor[2] - anchored[2]);
    assert.ok(drift < 2, 'Якорь зума ' + viewport.name + ', отклонение ' + drift);
    near(afterZoom.target[1], 0);
    for (let i = 0; i < 16; i++) await key('=', 'Equal');
    near((await cameraFrame(2)).distance, 300);
    await evaluate('window.visualCheck.cameraCompletion(false)');
    const firstBatch = await cameraFrame(0.61);
    assert.ok(firstBatch.distance >= 299.98);
    await evaluate('window.visualCheck.cameraCompletion(true)');
    const nextBatch = await cameraFrame(0.61);
    assert.ok(nextBatch.distance > firstBatch.distance);
    await key('0', 'Digit0');
    const resetPose = await cameraFrame(0.51);
    await evaluate('window.visualCheck.cameraCompletion(true)');
    const duplicate = await cameraFrame(0.61);
    near(duplicate.distance, resetPose.distance);
    duplicate.target.forEach((value, i) => near(value, resetPose.target[i]));
    if (pointerFov === 35) await toggleView();
    await cameraFrame(0.46);
    for (let i = 0; i < 16; i++) await key('-', 'Minus');
    const zoomLimit = await cameraFrame(2);
    near(zoomLimit.fov, 15);
    near(zoomLimit.distance, 2600);
    if (viewport.name === 'desktop') {
      await evaluate('window.visualCheck.cameraPhase("unitAction")');
      await cameraFrame(0.41);
      await call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
      await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + 2, y, buttons: 1 });
      await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x + 2, y, button: 'left', clickCount: 1 });
      const afterDrag = await cameraFrame(0.1);
      await evaluate('window.visualCheck.cameraPhase("placeTile")');
      near((await cameraFrame(0.41)).distance, afterDrag.distance);

      await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      await toggleView();
      near((await cameraFrame()).fov, 35);
      await call('Emulation.setEmulatedMedia', { features: [] });
    }
    console.log('Camera checks passed: ' + viewport.name);
  }
  if (cameraOnly) {
    assert.deepEqual(issues, [], 'Ошибки браузера');
    return;
  }

  const renderJson = await readFile(join(client, 'src/renderer3d/config/renderParams.json'), 'utf8');
  const render = JSON.parse(renderJson);
  const stripeOpacity = render.effects.ownership.stripeOpacity;

  // Проверки камеры прогрели шейдеры выбора мипла. Замеры геометрии
  // начинаются на чистом WebGL-контексте, чтобы сохранить сравнимую базу.
  for (const viewport of viewports) {
    await openScene(viewport);
    let activeNature;
    for (const enabled of [false, true]) {
      const name = `${viewport.name}-nature-${enabled ? 'on' : 'off'}`;
      const state = await evaluate(`window.visualCheck.natureFrame(${enabled})`);
      assert.equal(state.tiles, 58);
      assert.equal(state.models.length, enabled ? 12 : 0);
      const { data } = await call('Page.captureScreenshot', { format: 'png' });
      await writeFile(join(output, `${name}.png`), Buffer.from(data, 'base64'));
      captures.push({ name, ...state });
      if (enabled) activeNature = state;
    }
    const restoredNature = await evaluate('window.visualCheck.natureFrame(true)');
    assert.deepEqual(restoredNature.models, activeNature.models);
    for (const key of ['materials', 'programs', 'gpuGeometries']) assert.equal(restoredNature[key], activeNature[key]);
    const composition = await evaluate('window.visualCheck.checkNaturePlacement()');
    assert.deepEqual(composition.preview, composition.stay);
    assert.deepEqual(composition.falling, composition.stay);
    assert.equal(composition.duplicated, 0);
    if (viewport.name === 'desktop') {
      // Падающий тайл из предыдущего сценария компилирует вариант depth
      // для своего ракурса. Сравниваем число программ до и после самих батчей.
      const beforeLifecycle = await evaluate('window.visualCheck.inspect().resources.programs');
      const lifecycle = await evaluate('window.visualCheck.checkNatureBatchLifecycle()');
      assert.equal(lifecycle.steps.length, 4);
      assert.ok(lifecycle.steps.every((step, index) => !index || step.instances > lifecycle.steps[index - 1].instances));
      assert.equal(lifecycle.steps.at(-1).instances, activeNature.models.reduce((count, batch) => count + batch.count, 0));
      assert.ok(lifecycle.matrices && lifecycle.bounds && lifecycle.resources);
      assert.ok(lifecycle.maxError < 0.0001);
      assert.ok(lifecycle.retired > 0);
      assert.equal(lifecycle.disposed, lifecycle.retired);
      assert.equal(lifecycle.programs, beforeLifecycle);
      captures.push({ name: 'desktop-nature-lifecycle', ...lifecycle });
    }
    for (const view of views) {
      const frame = await capture(`${viewport.name}-${view}`, view);
      assert.ok(frame.flags > 0);
      assert.equal(frame.exposure, 1.15);
      assert.equal(frame.dpr, viewport.dpr);
      assert.equal(frame.shadowSize, viewport.shadowSize);
      assert.ok(frame.structures > 0 && Math.abs(frame.depthOffset - 0.025) < 1e-8);
      assert.deepEqual(frame.thumbnails, [{ source: 'instance', ready: true }]);
      assert.ok(frame.paintedMeshes > 0);
      if (view === 'city') {
        const clip = await evaluate('window.visualCheck.flagWindFrame(1)');
        const first = await call('Page.captureScreenshot', { format: 'png', clip });
        await evaluate('window.visualCheck.flagWindFrame(1.55)');
        const next = await call('Page.captureScreenshot', { format: 'png', clip });
        assert.notEqual(first.data, next.data, 'Полотно должно менять форму между двумя фазами ветра');
      }
    }
    const openRoads = await evaluate('window.visualCheck.roadFrame("open", 0)');
    assert.ok(openRoads.counts.junctions > 0);
    assert.equal(openRoads.counts.roads, 0);
    assert.equal(openRoads.counts.paved, 0);
    assert.equal(openRoads.counts.paving, 0);
    const { data: openRoadImage } = await call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(output, `${viewport.name}-roads-open.png`), Buffer.from(openRoadImage, 'base64'));
    const queuedRoads = await evaluate('window.visualCheck.roadFrame("queued", 0)');
    assert.equal(queuedRoads.counts.shades, 0);
    assert.equal(queuedRoads.counts.paving, 0);
    const buried = await evaluate('window.visualCheck.roadFrame("active", 0)');
    assert.equal(buried.counts.waves, 1);
    assert.ok(buried.counts.paving > 0);
    const leading = await evaluate('window.visualCheck.roadFrame("active", 100)');
    assert.deepEqual(leading.heights, buried.heights);
    assert.ok(leading.roadTimes.length > 1 && leading.roadTimes.every(value => value === 100));
    const { data: leadImage } = await call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(output, `${viewport.name}-roads-highlight.png`), Buffer.from(leadImage, 'base64'));
    const rising = await evaluate('window.visualCheck.roadFrame("active", 480)');
    const { data: waveRoadImage } = await call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(output, `${viewport.name}-roads-rising.png`), Buffer.from(waveRoadImage, 'base64'));
    const finished = await evaluate('window.visualCheck.roadFrame("active", 2500)');
    assert.ok(finished.heights.some((height, index) => height > buried.heights[index]));
    assert.ok(rising.heights.some((height, index) => height > buried.heights[index]));
    assert.equal(finished.counts.shades, 2);
    assert.equal(finished.counts.paving, 0);
    assert.deepEqual(finished.roadTimes, []);
    assert.ok(finished.counts.paved > queuedRoads.counts.paved);
    const settled = await evaluate('window.visualCheck.roadFrame("done", 2500)');
    assert.equal(settled.completionMeshes, 0);
    assert.deepEqual(settled.heights, finished.heights);
    assert.equal(settled.counts.paved, finished.counts.paved);
    const { data: roadImage } = await call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(output, `${viewport.name}-roads.png`), Buffer.from(roadImage, 'base64'));
    const roadMetrics = await evaluate('window.visualCheck.roadFrame("done", 2500, true)');
    assert.ok(roadMetrics.withDetails.calls > roadMetrics.baseline.calls);
    assert.ok(roadMetrics.withDetails.triangles > roadMetrics.baseline.triangles);
    captures.push({ name: `${viewport.name}-road-metrics`, ...roadMetrics });
    await capture(`${viewport.name}-roads-wide`, 'wide');
    await evaluate('window.visualCheck.roadFrame("open", 0)');

    for (const withRoad of [true, false]) {
      const litCells = state => [...new Set([...state.monasteryCells, ...state.fieldMaskCells])];
      const before = await evaluate(`window.visualCheck.monasteryFrame(${withRoad}, 0, false)`);
      const center = await evaluate(`window.visualCheck.monasteryFrame(${withRoad}, 150)`);
      assert.deepEqual(litCells(center), [center.center]);
      if (withRoad) {
        assert.deepEqual(center.monasteryCells, [center.center]);
        assert.equal(center.centerRoadTinted, true);
        assert.deepEqual(center.roadTimes, []);
      }
      assert.deepEqual(center.fieldMaskCells, [center.center]);
      const orthogonal = await evaluate(`window.visualCheck.monasteryFrame(${withRoad}, 330)`);
      assert.equal(litCells(orthogonal).length, 5);
      const diagonal = await evaluate(`window.visualCheck.monasteryFrame(${withRoad}, 450)`);
      assert.equal(litCells(diagonal).length, 9);
      const { data } = await call('Page.captureScreenshot', { format: 'png' });
      await writeFile(join(output, `${viewport.name}-monastery-highlight-${withRoad ? 'road' : 'field'}.png`), Buffer.from(data, 'base64'));
      const afterMonastery = await evaluate(`window.visualCheck.monasteryFrame(${withRoad}, 1150)`);
      assert.deepEqual(afterMonastery.completions, []);
      const removed = await evaluate(`window.visualCheck.monasteryFrame(${withRoad}, 1150, false)`);
      assert.equal(removed.resources.meshes, 0);
      assert.equal(removed.resources.materials, before.resources.materials);
      assert.equal(removed.retainedUnshared, 0);
      await evaluate(`window.visualCheck.monasteryFrame(${withRoad}, 450)`);
      const replayed = await evaluate(`window.visualCheck.monasteryFrame(${withRoad}, 1150, false)`);
      assert.equal(replayed.resources.meshes, 0);
      assert.equal(replayed.retainedUnshared, 0);
      for (const key of ['materials', 'programs', 'gpuGeometries']) assert.equal(replayed.resources[key], removed.resources[key]);
      captures.push({ name: `${viewport.name}-monastery-resources-${withRoad ? 'road' : 'field'}`,
        baseline: before.resources, active: diagonal.resources, settled: removed.resources, replayed: replayed.resources,
        retainedShared: removed.retainedShared });
      await evaluate('window.visualCheck.resetMonasteryFrame()');
    }

    if (viewport.name === 'desktop') {
      const monk = await evaluate('window.visualCheck.startMonasterySelection()');
      assert.ok(monk.centered && monk.overlay);
      await capture('desktop-monastery-monk', 'monastery');
      const { x, y } = monk.pointer;
      await call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
      await waitFor(() => evaluate('window.visualCheck.monasterySelection()?.featureId === "monastery"'), 'monastery meeple selection');
      assert.equal(await evaluate('window.visualCheck.confirmMonasteryMarker()'), true);
      await evaluate('window.visualCheck.endMonasterySelection()');
      assert.deepEqual(await evaluate('window.visualCheck.checkMonasteryPreviewAndPlacement()'), {
        preview: true, placement: true,
      });
    }

    if (process.argv.includes('--diagnose-shadows')) {
      for (const mode of ['disabled', 'no-terrain-cast', 'no-structure-receive']) {
        await evaluate(`window.visualCheck.shadowDiagnostic(${JSON.stringify(mode)})`);
        await capture(`${viewport.name}-shadows-${mode}`, 'city');
      }
      await evaluate('window.visualCheck.shadowDiagnostic("default")');
    }
    const scoring = await capture(`${viewport.name}-score`, 'city', 900);
    assert.match(scoring.badge, /^\+[1-9]\d*$/);
    assert.ok(scoring.badgeOpacity > 0.9);
    assert.ok(scoring.completions.length > 1);
    assert.ok(scoring.completions.every((opacity) => opacity > 0.1 && opacity <= 0.48));
    assert.equal(scoring.cityOrigins.length, scoring.completions.length);
    assert.ok(scoring.cityOrigins.every(([x, z]) =>
      Math.hypot(x - scoring.cityOrigins[0][0], z - scoring.cityOrigins[0][1]) < 0.001));
    const after = await evaluate('window.visualCheck.frame("city", 3000)');
    assert.deepEqual(after.completions, []);
    assert.equal(after.badgeOpacity, 0);
    const idle = await evaluate('window.visualCheck.frame("board")');
    assert.equal(idle.badge, null);

    await evaluate('window.visualCheck.startPreview()');
    const preview = (await capture(`${viewport.name}-preview`, 'city')).preview;
    assert.equal(preview.border, 'cfb582');
    assert.equal(preview.emissive, 0);
    assert.ok(preview.hatchOpacity.length > 0);
    assert.ok(preview.hatchOpacity.every((opacity) => Math.abs(opacity - stripeOpacity) < 0.005));
    if (viewport.name === 'desktop') {
      const { x, y } = preview.pointer;
      await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await waitFor(() => evaluate('window.visualCheck.inspect().preview.border === "f0d7a5"'), 'preview hover');
      const hovered = (await capture('desktop-preview-hover', 'city')).preview;
      assert.ok(hovered.opacity > preview.opacity);
      assert.equal(hovered.emissive, 0);
      await call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
      const rotated = (await evaluate('window.visualCheck.frame("city")')).preview;
      assert.notEqual(rotated.rotation, preview.rotation);
      assert.ok(Math.abs(rotated.yaw - preview.yaw) > 0.5);
      assert.deepEqual(rotated.slotRotation, preview.slotRotation);
      await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 8, y: 8 });
      await waitFor(() => evaluate('window.visualCheck.inspect().preview.border === "cfb582"'), 'preview pointer out');
    }
    await capture(`${viewport.name}-preview-wide`, 'wide');
    await evaluate('window.visualCheck.cancelPreview()');
    assert.equal((await evaluate('window.visualCheck.frame("board")')).preview, null);

    await evaluate(`document.querySelector(${JSON.stringify(deckButton)}).click()`);
    await waitFor(() => evaluate(`(() => {
      const { thumbnails, templateCount } = window.visualCheck.inspect();
      return thumbnails.filter(tile => tile.source === 'template' && tile.ready).length === templateCount;
    })()`), 'deck thumbnails');
    const deck = await capture(`${viewport.name}-deck`, 'board');
    assert.equal(deck.thumbnails.filter(tile => tile.source === 'template' && tile.ready).length, deck.templateCount);
    if (viewport.name === 'desktop') {
      for (const kind of ['city', 'road']) {
        const metrics = await evaluate(`window.visualCheck.benchmarkCompletion(${JSON.stringify(kind)})`);
        assert.ok(metrics.features >= 12 && metrics.settledRoads >= 20);
        assert.equal(metrics.active.meshes, metrics.features);
        assert.equal(metrics.baseline.meshes, 0);
        assert.equal(metrics.completionKept && metrics.ownershipKept && metrics.coordinateKept, true);
        assert.equal(metrics.disposedWhileShared, 0);
        assert.equal(metrics.disposedAfterLastUser, 1);
        assert.equal(metrics.disposedMaterials, metrics.active.meshes);
        for (const snapshot of metrics.repeatedBaseline) {
          assert.equal(snapshot.meshes, 0);
          for (const key of ['materials', 'programs', 'gpuGeometries']) assert.equal(snapshot[key], metrics.repeatedBaseline[0][key]);
        }
        captures.push({ name: `desktop-${kind}-completion-resources`, ...metrics });
      }
    }
  }
  await checkSandbox({ call, evaluate, origin });
}

async function checkSandbox({ call, evaluate, origin }) {
  // Открываем песочницу горячей клавишей и проверяем настоящий интерфейс.
  await call('Emulation.setDeviceMetricsOverride', {
    width: 1280, height: 800, deviceScaleFactor: 1.5, mobile: false,
  });
  await call('Emulation.setTouchEmulationEnabled', { enabled: false });
  await call('Page.navigate', { url: origin });
  await waitFor(() => evaluate('document.querySelector("h1")?.textContent === "Fiefdom"'), 'main menu');
  await evaluate('window.dispatchEvent(new KeyboardEvent("keydown", { key: "F2", bubbles: true }))');
  await waitFor(() => evaluate('document.querySelector("canvas")?.width > 300'), 'sandbox tile renderer');

  async function captureSandbox(name) {
    await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))');
    const { data } = await call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(output, `${name}.png`), Buffer.from(data, 'base64'));
    captures.push({ name });
  }

  async function sandboxCanvasFrame() {
    const clip = await evaluate(`(() => {
      const { left, top, right, bottom } = document.querySelector('canvas').getBoundingClientRect();
      const x = Math.max(left, 0), y = Math.max(top, 0);
      return { x, y, width: Math.min(right, innerWidth) - x, height: Math.min(bottom, innerHeight) - y, scale: 1 };
    })()`);
    const { data } = await call('Page.captureScreenshot', { format: 'png', clip });
    return data;
  }

  async function clickButton(label) {
    await evaluate(`[...document.querySelectorAll("button")].find(button => button.textContent.includes(${JSON.stringify(label)})).click()`);
  }

  async function setCheckbox(label, checked) {
    const state = await evaluate(`(() => {
      const input = [...document.querySelectorAll("label")]
        .find(element => element.textContent.trim() === ${JSON.stringify(label)})?.querySelector("input[type=checkbox]");
      if (input && input.checked !== ${checked}) input.click();
      return input?.checked;
    })()`);
    assert.equal(state, checked);
  }

  // Категории меняют состав редактора без пересоздания сцены.
  const selectCategory = label => evaluate(`[...document.querySelectorAll('[data-geometry-workspace] nav button')]
    .find(button => button.textContent === ${JSON.stringify(label)}).click()`);
  const pageStart = await evaluate('performance.timeOrigin');
  for (const [label, expected, excluded] of [['Дороги', 'Шаг дорожной сетки', 'Шаг городского контура'],
    ['Города', 'Шаг городского контура', 'Шаг дорожной сетки'],
    ['Рельеф', 'Рельеф полей', 'Сравнение эффектов'],
    ['Рендер', 'Сравнение эффектов', 'Рельеф полей']]) {
    await selectCategory(label);
    const panel = await evaluate('document.querySelector("[data-parameters]").textContent');
    assert.ok(panel.includes(expected) && !panel.includes(excluded), label);
  }

  await call('Emulation.setDeviceMetricsOverride', {
    width: 390, height: 844, deviceScaleFactor: 1, mobile: true,
  });
  await call('Emulation.setTouchEmulationEnabled', { enabled: true });
  await evaluate('document.querySelector("[data-parameters]").open = false');
  await selectCategory('Рельеф');
  assert.ok(await evaluate(`(() => {
    const panel = document.querySelector('[data-parameters]');
    const nav = document.querySelector('[aria-label="Категории параметров"]');
    return panel.open && panel.scrollWidth <= panel.clientWidth &&
      nav.querySelector('[aria-pressed="true"]').getBoundingClientRect().height >= 44;
  })()`), 'Категория открывает панель на мобильном экране без горизонтальной прокрутки');

  await call('Emulation.setDeviceMetricsOverride', {
    width: 1280, height: 800, deviceScaleFactor: 1.5, mobile: false,
  });
  await call('Emulation.setTouchEmulationEnabled', { enabled: false });
  await selectCategory('Все');
  assert.equal(await evaluate('performance.timeOrigin'), pageStart, 'Смена категории сохраняет страницу Geometry Lab');

  assert.ok(await evaluate('document.body.textContent.includes("Палитра Painterly")'));
  assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll("input[type=color]"),
    input => input.closest("label")?.textContent.trim()).sort()`), ['Цвет виньетки', 'Цвет тени']);
  const renderPath = join(client, 'src/renderer3d/config/renderParams.json');
  const [geometryJson, renderJson] = await Promise.all([
    readFile(join(client, 'src/geometry/config/geometryParams.json'), 'utf8'),
    readFile(renderPath, 'utf8'),
  ]);
  const geometry = JSON.parse(geometryJson);
  const render = JSON.parse(renderJson);
  const { shapes, tessellation, noiseByType, town } = geometry;
  assert.ok(await evaluate(`(() => {
    const summary = [...document.querySelectorAll("summary")].find(item => item.textContent.trim() === "Монастырь");
    const panel = summary?.parentElement?.textContent ?? "";
    return ["Масштаб монастыря", "Высота основания", "Доля ширины у входа", "Длина сужения", "Выравнивание рельефа", "Затухание выравнивания"]
      .every(label => panel.includes(label));
  })()`));
  // Числовое поле должно отображать масштаб из JSON без преобразования.
  const monasteryScale = () => evaluate(`(() => {
    const labels = [...document.querySelectorAll("span")];
    const field = labels.find(label => label.textContent.trim() === "Масштаб монастыря")?.parentElement;
    return [field?.querySelector('input[type="number"]')?.value,
      field?.querySelector('input[type="number"]')?.value].map(Number);
  })()`);
  assert.deepEqual(await monasteryScale(), [shapes.monastery.scale, shapes.monastery.scale]);
  async function selectSandboxTile(id, instance = 0) {
    await evaluate(`(() => {
      const prefix = ${JSON.stringify(id + '#')};
      const select = [...document.querySelectorAll("select")].find(element => [...element.options]
        .some(option => option.value.startsWith(prefix)));
      const matches = [...select.options].filter(option => option.value.startsWith(prefix));
      select.value = matches[${instance}].value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);
  }
  await selectSandboxTile('tile_FFRF-M');
  await captureSandbox('sandbox-monastery-entrance');
  await selectSandboxTile('tile_CFFF-G');
  await setCheckbox('📍 Споты (авто)', true);
  await waitFor(() => evaluate('!!document.querySelector(\'[data-auto-spot="garden"] circle\')'), 'точка установки аббата в саду');
  await selectSandboxTile('tile_RFRF');
  const shadowPasses = () => evaluate('Number(document.querySelector("[data-shadow-updates]")?.dataset.shadowUpdates)');
  await waitFor(async () => await shadowPasses() > 0, 'карта солнечных теней в Geometry Lab');
  const cachedPasses = await shadowPasses();
  await clickButton('Обновить солнечную карту');
  await waitFor(async () => await shadowPasses() > cachedPasses, 'обновление карты по запросу');
  const manualPasses = await shadowPasses();
  await setCheckbox('Кешировать солнечную карту', false);
  await waitFor(async () => await shadowPasses() > manualPasses + 1, 'проходы при отключённом кеше');
  await setCheckbox('Кешировать солнечную карту', true);
  await setCheckbox('Показать фигуры для сравнения', true);
  await captureSandbox('sandbox-contact-shadows');
  const withContact = await sandboxCanvasFrame();
  await setCheckbox('Включить контактные тени', false);
  await waitFor(async () => await sandboxCanvasFrame() !== withContact, 'контактные тени меняют кадр');
  await setCheckbox('Включить контактные тени', true);
  await setCheckbox('Показать фигуры для сравнения', false);
  const withVignette = await sandboxCanvasFrame();
  await setCheckbox('Включить виньетку', false);
  await waitFor(async () => await sandboxCanvasFrame() !== withVignette, 'виньетка меняет кадр');
  await setCheckbox('Включить виньетку', true);

  assert.equal(await evaluate('document.querySelectorAll("[data-road-diagnostic]").length'), 0);
  await setCheckbox('Диагностика дорог', true);
  await waitFor(() => evaluate('document.querySelector("[data-road-diagnostic]")?.querySelectorAll("polyline").length === 6'), 'road diagnostics');
  await captureSandbox('sandbox-road-diagnostics');
  await evaluate(`document.querySelector('[data-param-group="tessellation-road"] > summary').click()`);
  const spacingField = `[...document.querySelectorAll("span")].find(item => item.textContent === "Шаг дорожной сетки").parentElement`;
  assert.ok(await evaluate(`(${spacingField}).querySelector('input').getClientRects().length > 0`),
    'Шаг дорожной сетки открыт сразу после раскрытия группы');
  const roadSpacing = () => evaluate(`Number((${spacingField}).querySelector('input[type="number"]').value)`);
  const roadSamples = () => evaluate('document.querySelector("[data-road-diagnostic] polyline").points.numberOfItems');
  const defaultSamples = await roadSamples();
  async function editNumber(selector, value) {
    await evaluate(`(() => {
      const field = ${selector};
      for (let parent = field.parentElement; parent; parent = parent.parentElement) {
        if (parent instanceof HTMLDetailsElement) parent.open = true;
      }
      field.focus();
      field.select();
      if (document.activeElement !== field) throw new Error('Numeric control is not focusable');
    })()`);
    await call('Input.insertText', { text: String(value) });
    await evaluate('document.activeElement.blur()');
  }
  const setRoadSpacing = value => editNumber(`(${spacingField}).querySelector('input[type="number"]')`, value);
  assert.equal(await roadSpacing(), tessellation.roadSampleSpacing);
  await setRoadSpacing(6);
  await waitFor(async () => await roadSpacing() === 6, 'coarse road grid');
  const coarseSamples = await roadSamples();
  await setRoadSpacing(1.5);
  await waitFor(async () => await roadSamples() > coarseSamples, 'denser road grid');
  assert.equal(await roadSpacing(), 1.5);
  const cityTessellation = '[data-param-group="tessellation-city"]';
  const citySpacingInput = `document.querySelector('${cityTessellation} input[type=number]')`;
  const citySpacing = () => evaluate(`Number((${citySpacingInput}).value)`);
  const alternateCitySpacing = tessellation.citySampleSpacing === 3 ? 5 : 3;
  await editNumber(citySpacingInput, alternateCitySpacing);
  await waitFor(async () => await citySpacing() === alternateCitySpacing, 'изменён шаг городского контура');
  const resetTessellation = section => evaluate(`document.querySelector('[data-param-group="tessellation-${section}"] button').click()`);
  await resetTessellation('road');
  await waitFor(async () => await roadSpacing() === tessellation.roadSampleSpacing, 'reset road grid');
  assert.equal(await citySpacing(), alternateCitySpacing, 'Сброс дорожной сетки сохраняет шаг города');
  await resetTessellation('city');
  await waitFor(async () => await citySpacing() === tessellation.citySampleSpacing, 'восстановлен шаг городского контура');
  await waitFor(async () => await roadSamples() === defaultSamples, 'reset road geometry');
  await evaluate(`document.querySelector('[data-param-group="tessellation-road"] > summary').click()`);

  const roadAxis = () => evaluate('document.querySelector("[data-road-diagnostic] polyline:nth-child(2)")?.getAttribute("points")');
  const firstAxis = await roadAxis();
  assert.ok(firstAxis);
  await selectSandboxTile('tile_RFRF', 1);
  await waitFor(async () => Boolean(await roadAxis()) && await roadAxis() !== firstAxis, 'different road axis for the second instance');
  await selectSandboxTile('tile_RFRF');
  await waitFor(async () => await roadAxis() === firstAxis, 'same axis after switching back');

  await evaluate(`[...document.querySelectorAll("summary")].find(item => item.textContent.includes("Шум Перлина")).click()`);
  const seedInput = `[...document.querySelectorAll('label')].find(label => label.textContent.trim() === 'Общее зерно').querySelector('input')`;
  const setSeed = (value) => evaluate(`(() => {
    const input = ${seedInput};
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(value)});
    input.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  const field = (section, label) => `[...document.querySelectorAll('span')].find(item => {
    const heading = item.closest('details')?.querySelector(':scope > summary');
    return item.textContent === ${JSON.stringify(label)} &&
      (heading?.firstElementChild ?? heading)?.textContent.trim() === ${JSON.stringify(section)};
  }).parentElement`;
  const readNumber = (section, label) => evaluate(`Number((${field(section, label)}).querySelector('input[type=number]').value)`);
  const setNumber = async (section, label, value) => {
    await editNumber(`(${field(section, label)}).querySelector('input[type=number]')`, value);
    await waitFor(async () => Math.abs(await readNumber(section, label) - value) < 1e-8, section + ' / ' + label);
  };
  assert.equal(await readNumber('Деформация дороги', 'Основной изгиб'), noiseByType.road.deformationAmplitude);
  assert.equal(await readNumber('Шум городского контура', 'Дистанция затухания'), noiseByType.city.fadeDistance);
  const wallRise = 'Рост стен (доля анимации)';
  const animationGroup = 'Появление стен и застройки';
  const defaultRise = render.effects.completion.city.walls.riseFraction;
  const alternateRise = defaultRise === 0.5 ? 0.6 : 0.5;
  await setNumber(animationGroup, wallRise, alternateRise);
  await clickButton('Сбросить стены');
  assert.equal(await readNumber(animationGroup, wallRise), alternateRise, 'Сброс геометрии стен сохраняет анимацию');
  await clickButton('Сбросить анимацию города');
  assert.equal(await readNumber(animationGroup, wallRise), defaultRise);
  await setSeed('visual-roads');
  await waitFor(async () => await roadAxis() !== firstAxis, 'geometry changes with the sandbox seed');
  await setSeed('sandbox');
  await waitFor(async () => await roadAxis() === firstAxis, 'sandbox seed reproduces the original geometry');

  const tileSeedGroup = '[...document.querySelectorAll("summary")].find(summary => summary.textContent.includes("Зерно тайла"))';
  await evaluate(`${tileSeedGroup}.click()`);
  const editTileSeed = value => evaluate(`(() => {
    const input = (${tileSeedGroup}).parentElement.querySelector('input[type=text]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await editTileSeed('visual-tile-seed');
  await waitFor(async () => await roadAxis() !== firstAxis, 'temporary seed changes the selected instance');
  await clickButton('Вернуть исходное зерно');
  await waitFor(async () => await roadAxis() === firstAxis, 'reset temporary seed');
  await clickButton('Подобрать');
  await waitFor(async () => await roadAxis() !== firstAxis, 'random temporary seed');
  await clickButton('Вернуть исходное зерно');
  await waitFor(async () => await roadAxis() === firstAxis, 'reset random seed');

  await clickButton('Галерея');
  await setCheckbox('Только tile_RFRF', true);
  const straightCards = await evaluate(`[...document.querySelectorAll('button')].filter(button => button.querySelector('svg[viewBox="-53 -53 106 106"]')).map(button => button.textContent)`);
  assert.ok(straightCards.length > 1 && straightCards.every(label => label.includes('tile_RFRF#')));
  await captureSandbox('sandbox-road-instances');
  await clickButton('Тайл');

  await setCheckbox('Диагностика дорог', false);
  await selectSandboxTile('tile_CRRR');
  await captureSandbox('sandbox-road-junction-city');
  await evaluate(`[...document.querySelectorAll('summary')].find(item => item.textContent.trim() === 'Завершение дорог').click()`);
  await evaluate(`(() => {
    const select = [...document.querySelectorAll('label span')].find(span => span.textContent === 'Второй победитель')
      .parentElement.querySelector('select');
    select.selectedIndex = 1;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await setNumber('Завершение дорог', 'Подъём одного камня (мс)', 650);
  await setCheckbox('Показывать столбики', false);
  await setCheckbox('Предпросмотр завершённой дороги', true);
  const tileWhileRising = await sandboxCanvasFrame();
  await delay(1200);
  assert.ok(await sandboxCanvasFrame() !== tileWhileRising, 'На отдельном тайле камни должны подниматься');
  await captureSandbox('sandbox-road-curbs-wave');
  await setCheckbox('Предпросмотр завершённой дороги', false);
  const tileUnfinished = await sandboxCanvasFrame();
  await setCheckbox('Анимация волны', false);
  await setCheckbox('Предпросмотр завершённой дороги', true);
  await waitFor(async () => await sandboxCanvasFrame() !== tileUnfinished, 'static sandbox road completion');
  const staticCurbs = await sandboxCanvasFrame();
  await setCheckbox('Показывать столбики', true);
  await waitFor(async () => await sandboxCanvasFrame() !== staticCurbs, 'bollards with road wave disabled');
  await captureSandbox('sandbox-road-curbs-wave-off');
  await setCheckbox('Показывать столбики', false);
  await setCheckbox('Предпросмотр завершённой дороги', false);
  await setCheckbox('Анимация волны', true);
  await setCheckbox('Каркас', true);
  await captureSandbox('sandbox-road-junction-city-wireframe');
  await setCheckbox('Каркас', false);
  await selectSandboxTile('tile_CCFC');
  await waitFor(() => evaluate('document.querySelector("[data-city-diagnostic]")?.textContent.includes("смещение")'), 'city diagnostics');
  await captureSandbox('sandbox-tile');
  await clickButton('Доска');
  await clickButton('3D доска');
  await waitFor(() => evaluate('document.querySelector("canvas")?.width > 300'), 'sandbox board renderer');
  assert.ok(await evaluate(`![...document.querySelectorAll('label')]
    .some(label => /Источник волны|Предпросмотр завершённой дороги/.test(label.textContent))`));
  assert.equal(await evaluate(`[...document.querySelectorAll('button')]
    .filter(button => /Проиграть появление|Повторить.*волну/.test(button.textContent)).length`), 1);
  await setCheckbox('🏰 Стены', false);
  await setCheckbox('🏘 Застройка', false);
  await captureSandbox('sandbox-board-completed-roads');
  const withNature = await sandboxCanvasFrame();
  await setCheckbox('Природные пропсы', false);
  await waitFor(async () => await sandboxCanvasFrame() !== withNature, 'hide sandbox nature props');
  await captureSandbox('sandbox-board-nature-off');
  await setCheckbox('Природные пропсы', true);
  await waitFor(async () => await sandboxCanvasFrame() === withNature, 'restore sandbox nature props');
  const finishedRoads = await sandboxCanvasFrame();
  const playRoads = (value) => evaluate(`(() => {
    const play = [...document.querySelectorAll('button')].find(button => button.textContent.includes('Проиграть появление'));
    const random = Math.random;
    let picks = 0;
    try {
      Math.random = () => { picks++; return ${value}; };
      play.click();
    } finally {
      Math.random = random;
    }
    return picks;
  })()`);
  assert.equal(await playRoads(0), 4, 'Четыре замкнутые дороги должны получить собственные источники');
  await waitFor(async () => await sandboxCanvasFrame() !== finishedRoads, 'simultaneous sandbox road waves');
  await delay(2000);
  let latestRoadFrame = await sandboxCanvasFrame();
  await waitFor(async () => {
    const frame = await sandboxCanvasFrame();
    const stable = frame === latestRoadFrame;
    latestRoadFrame = frame;
    return stable;
  }, 'stable sandbox road waves');
  await captureSandbox('sandbox-board-road-wave');
  assert.equal(await playRoads(0.99), 4, 'Повтор выбирает источники заново');
  await waitFor(async () => await sandboxCanvasFrame() !== latestRoadFrame, 'sandbox road replay starts');
  await waitFor(async () => await sandboxCanvasFrame() === finishedRoads, 'sandbox road replay restores the board');
  await clickButton('Новая доска');
  assert.equal(await playRoads(0.5), 1, 'Новая доска выбирает источники из текущих замкнутых дорог');
  await setCheckbox('Показывать столбики', true);
  await setCheckbox('🏰 Стены', true);
  await setCheckbox('🏘 Застройка', true);
  const setBoardSeed = (value) => evaluate(`(() => {
    const label = [...document.querySelectorAll('label')].find(item => item.textContent.trim() === 'Seed доски');
    const input = label.querySelector('input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  // Эта раскладка содержит замкнутые города, но ни одной замкнутой дороги.
  await setBoardSeed('roads-audit-3');
  await waitFor(() => evaluate('/стены: городов [1-9]/.test(document.body.textContent)'), 'sandbox city without completed roads');
  assert.equal(await playRoads(0.5), 0);
  const wallAnimating = () => evaluate(`[...document.querySelectorAll('label')]
    .find(label => /^Рост\\s*\\d+%$/.test(label.textContent.trim()))?.querySelector('input').valueAsNumber < 1`);
  await waitFor(wallAnimating, 'city animation without any road sources');
  await waitFor(async () => !(await wallAnimating()), 'city animation finishes');
  await setBoardSeed('seam-board');
  await clickButton('Найти доску с городом');
  await waitFor(() => evaluate('/стены: городов [1-9]/.test(document.body.textContent)'), 'sandbox closed city');
  await waitFor(() => evaluate('/застройка: городов [1-9]/.test(document.body.textContent)'), 'sandbox city buildings');
  await captureSandbox('sandbox-board');
  const flagPanel = `[...document.querySelectorAll('summary')].find(item =>
    item.firstElementChild?.textContent === 'Флаги').parentElement`;
  const filePanel = 'document.querySelector(\'[data-param-group="file"]\')';
  const selectPreset = label => evaluate(`[...(${filePanel}).querySelectorAll('[aria-pressed]')].find(button =>
    button.textContent.trim().startsWith(${JSON.stringify(label)})).click()`);
  const cityStats = () => evaluate(`Array.from(document.querySelectorAll('span'), span => span.textContent.trim())
    .filter(label => /^(стены|застройка): городов/.test(label))`);
  const originalStats = await cityStats();
  await selectPreset('Рендер');
  const importedRender = {
    ...render, fieldShading: { ...render.fieldShading, flatShadingStrength: 0.41 },
    props: { ...render.props, flags: {
      ...render.props.flags, scale: 1.6, wind: { ...render.props.flags.wind, enabled: false, directionDegrees: 90 },
    } },
  };
  await evaluate(`(() => {
    const panel = ${flagPanel};
    panel.querySelector('summary').click();
    const data = new DataTransfer();
    data.items.add(new File([JSON.stringify(${JSON.stringify(importedRender)})], 'visual.json', { type: 'application/json' }));
    const input = (${filePanel}).querySelector('input[type=file]');
    input.files = data.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitFor(() => evaluate('document.body.textContent.includes("Загружено: visual.json")'), 'sandbox render preset');
  assert.deepEqual(await evaluate(`Array.from((${flagPanel}).querySelectorAll('input[type=number]'))
    .slice(0, 3).map(input => Number(input.value))`), [1.6, 0.6667, 90]);
  assert.equal(await evaluate(`(${flagPanel}).querySelector('label input[type=checkbox]:checked')?.closest('label')?.textContent`), 'Показывать флаги');
  assert.deepEqual(await cityStats(), originalStats);
  await captureSandbox('sandbox-flags-turned');
  try {
    await evaluate(`[...(${filePanel}).querySelectorAll('button')].find(button => button.textContent.includes('Сохранить')).click()`);
    await waitFor(() => evaluate(`(${filePanel}).textContent.includes('Сохранено:')`), 'запись пресета рендера');
    assert.deepEqual(JSON.parse(await readFile(renderPath, 'utf8')), importedRender);
    assert.equal(await readFile(join(client, 'src/geometry/config/geometryParams.json'), 'utf8'), geometryJson);
  } finally {
    await writeFile(renderPath, renderJson);
  }
  await evaluate(`[...(${filePanel}).querySelectorAll('button')].find(button => button.textContent.includes('По умолчанию')).click()`);
  await selectPreset('Геометрия');
  await evaluate(`(${flagPanel}).querySelector('summary').click()`);
  if (process.argv.includes('--city-matrix')) {
    // У всех вариантов одинаковые экземпляры и зерно. После одного
    // эксперимента восстанавливаем параметр до следующего сравнения.
    for (const [section, label, base, variants, name] of [
      ['Шум городского контура', 'Амплитуда', noiseByType.city.areaAmplitude, [10, 20], 'amplitude'],
      ['Шум городского контура', 'Частота', noiseByType.city.areaFrequency, [0.005, 0.015], 'frequency'],
      ['Шум городского контура', 'Дистанция затухания', noiseByType.city.fadeDistance, [15, 35], 'fade'],
      ['Сетка городского контура', 'Шаг городского контура', tessellation.citySampleSpacing, [3, 7], 'spacing'],
      ['Улицы (Вороной + Лаплас)', 'Доля второстепенных улиц', town.streets.keepFraction, [0.4, 0.6], 'blocks'],
    ]) {
      for (const variant of variants) {
        await setNumber(section, label, variant);
        await waitFor(() => evaluate(`![...document.querySelectorAll('div')].some(element =>
          element.childElementCount === 0 && element.textContent.trim() === '⏳ Пересчёт…' &&
          getComputedStyle(element).visibility === 'visible')`), 'updated city layout');
        await captureSandbox(`sandbox-city-wall-${name}-${variant}`);
      }
      await setNumber(section, label, base);
    }
  }
  await setCheckbox('Динамические тени', false);
  await setCheckbox('Каркас', true);
  await captureSandbox('sandbox-wireframe');
  await setCheckbox('Каркас', false);
  await setCheckbox('Динамические тени', true);

  await evaluate(`(() => {
    const data = new DataTransfer();
    data.items.add(new File([JSON.stringify({ generation: {} })], "legacy.json", { type: "application/json" }));
    const input = document.querySelector('input[type=file]');
    input.files = data.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  await waitFor(() => evaluate('document.body.textContent.includes("geometryParams.generation")'), 'legacy preset rejected');
  assert.deepEqual(await monasteryScale(), [shapes.monastery.scale, shapes.monastery.scale]);
  const updatedGeometry = { ...geometry, shapes: { ...geometry.shapes, monastery: { ...shapes.monastery, scale: 0.52 } },
    mesh: { ...geometry.mesh, baseHeight: 9 } };
  await evaluate(`(() => {
    const data = new DataTransfer();
    data.items.add(new File([JSON.stringify(${JSON.stringify(updatedGeometry)})], 'geometry.json', { type: 'application/json' }));
    const input = document.querySelector('input[type=file]');
    input.files = data.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitFor(() => evaluate('document.body.textContent.includes("Загружено: geometry.json")'), 'sandbox geometry preset');
  assert.deepEqual(await monasteryScale(), [0.52, 0.52]);
  assert.ok(await evaluate('document.body.textContent.includes("несохранённые изменения")'));
  assert.ok(await evaluate('Array.from(document.querySelectorAll("input[type=number]")).some(input => input.value === "9" && input.closest("details")?.textContent.includes("Подложка"))'));

  const sandboxPageStart = await evaluate('performance.timeOrigin');
  for (const [route, current, badField] of [['__geometry-params', geometryJson, 'generation'], ['__render-params', renderJson, 'flags']]) {
    const request = body => fetch(origin + '/' + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    const bad = await request(JSON.stringify({ ...JSON.parse(current), [badField]: {} }));
    assert.equal(bad.status, 400);
    assert.match((await bad.json()).error, new RegExp(badField));
    const valid = await request(current);
    assert.equal(valid.status, 200, await valid.text());
  }
  await delay(500);
  assert.equal(await evaluate('performance.timeOrigin'), sandboxPageStart, 'Saving presets must not reload the sandbox');
  assert.ok(await evaluate('document.body.textContent.includes("Загружено: geometry.json")'));
  assert.deepEqual(issues.filter(issue => !compilerWarning(issue)), [], 'Browser reported rendering issues');
}

try {
  await checkBrowser();
} catch (error) {
  console.error(`Browser check failed. Report: ${reportPath}`);
  throw error;
} finally {
  backend?.kill();
  if (devtools) {
    await Promise.race([devtools.call('Browser.close').catch(() => {}), delay(1500)]);
  }
  devtools?.close();
  browser?.kill();
  await server?.close();
  await writeFile(reportPath, JSON.stringify({ software, captures, issues }, null, 2));
  assert.equal(dirname(profileDir), tempRoot);
  await rm(profileDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
}
console.log(`${ui ? 'UI' : cameraOnly ? 'Camera' : 'Visual'} checks passed. Report: ${reportPath}`);
