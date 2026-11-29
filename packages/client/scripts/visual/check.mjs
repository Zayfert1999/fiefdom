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
const output = join(client, software ? 'visual-software-results.turbo' : 'visual-results.turbo');
const views = ['city', 'board', 'wide'];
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
      // Try the next browser installation.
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
      if (type === 'error' || (type === 'warning' && /webgl|shader/i.test(detail))) issues.push(detail);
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

try {
  await mkdir(output, { recursive: true });
  server = await createServer({ root: client, base: '/', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  let browserError;
  browser = spawn(browserPath, [
    '--headless=new', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-renderer-backgrounding',
    '--remote-debugging-port=0', `--user-data-dir=${profileDir}`,
    '--enable-unsafe-swiftshader', ...(software ? ['--use-angle=swiftshader'] : []),
    ...(typeof process.getuid === 'function' && process.getuid() === 0 ? ['--no-sandbox'] : []),
    'about:blank',
  ], { stdio: 'ignore', windowsHide: true });
  const exited = new Promise((done) => browser.once('exit', done));
  browser.once('error', (error) => { browserError = error; });

  const port = await waitFor(async () => {
    if (browserError) throw browserError;
    if (browser.exitCode !== null) throw new Error(`Chromium exited with ${browser.exitCode}`);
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

  async function capture(name, view, scoreMs) {
    const state = await evaluate(`window.visualCheck.frame(${JSON.stringify(view)}, ${scoreMs ?? 'null'})`);
    assert.equal(state.tiles, 58);
    assert.equal(state.markers, 2);
    assert.equal(state.groundedMarkers, state.markers);
    assert.ok(state.shields > 0 && state.calls > 0 && state.triangles > 0);
    const { data } = await call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(output, `${name}.png`), Buffer.from(data, 'base64'));
    const { meshes, ...metrics } = state;
    captures.push({ name, ...metrics });
    console.log(`${name}: ${state.calls} draw calls`);
    return { ...metrics, meshes };
  }

  const profileButton = 'button[aria-label="Переключить профиль рендера"]';
  const deckButton = 'button[title^="Посмотреть колоду"]';
  const toggle = () => evaluate(`document.querySelector(${JSON.stringify(profileButton)}).click()`);
  for (const viewport of viewports) {
    await call('Emulation.setDeviceMetricsOverride', {
      width: viewport.width, height: viewport.height, deviceScaleFactor: viewport.dpr, mobile: false,
    });
    await call('Emulation.setTouchEmulationEnabled', { enabled: viewport.name === 'mobile' });
    await call('Page.navigate', { url: `${origin}/scripts/visual/scene.html?renderProfile=painterly` });
    await waitFor(() => evaluate('window.visualCheck?.ready()'), 'game board renderer');
    const painterly = new Map();
    for (const view of views) {
      const frame = await capture(`${viewport.name}-painterly-${view}`, view);
      assert.equal(frame.exposure, 1.15);
      assert.equal(frame.dpr, viewport.dpr);
      assert.equal(frame.shadowSize, viewport.shadowSize);
      assert.ok(frame.structures > 0 && Math.abs(frame.depthOffset - 0.025) < 1e-8);
      assert.deepEqual(frame.tileColors, ['#718d50']);
      painterly.set(view, frame);
    }

    if (process.argv.includes('--diagnose-shadows')) {
      for (const mode of ['disabled', 'no-terrain-cast', 'no-structure-receive']) {
        await evaluate(`window.visualCheck.shadowDiagnostic(${JSON.stringify(mode)})`);
        await capture(`${viewport.name}-shadows-${mode}`, 'city');
      }
      await evaluate('window.visualCheck.shadowDiagnostic("default")');
    }
    await toggle();
    for (const view of views) {
      const frame = await capture(`${viewport.name}-classic-${view}`, view);
      assert.equal(frame.exposure, 1);
      assert.equal(frame.shadowSize, 4096);
      assert.deepEqual(frame.tileColors, ['#6a994e']);
      assert.deepEqual(frame.meshes, painterly.get(view).meshes);
      frame.camera.forEach((coordinate, axis) => assert.ok(Math.abs(coordinate - painterly.get(view).camera[axis]) < 1e-6));
    }
    await toggle();

    const scoring = await capture(`${viewport.name}-painterly-score`, 'city', 900);
    assert.match(scoring.badge, /^\+[1-9]\d*$/);
    assert.ok(scoring.badgeOpacity > 0.9);
    assert.ok(scoring.completions.length > 1);
    assert.ok(scoring.completions.every((opacity) => opacity > 0.1 && opacity <= 0.48));
    assert.equal(new Set(scoring.sweepPositions).size, 1);
    const sweep = await evaluate('window.visualCheck.frame("city", 1450)');
    assert.equal(sweep.sweepPositions.length, scoring.sweepPositions.length);
    assert.ok(sweep.sweepPositions[0] > scoring.sweepPositions[0]);
    const after = await evaluate('window.visualCheck.frame("city", 3000)');
    assert.deepEqual(after.completions, []);
    assert.equal(after.badgeOpacity, 0);
    const idle = await evaluate('window.visualCheck.frame("board")');
    assert.equal(idle.badge, null);

    await evaluate(`document.querySelector(${JSON.stringify(deckButton)}).click()`);
    await waitFor(() => evaluate('window.visualCheck.inspect().tileColors.length > 1'), 'deck modal');
    const deck = await capture(`${viewport.name}-painterly-deck`, 'board');
    assert.ok(deck.tileColors.every((color) => color === '#718d50'));
    await toggle();
    await waitFor(() => evaluate('window.visualCheck.inspect().tileColors.every(color => color === "#6a994e")'), 'classic deck palette');
  }
  assert.deepEqual(issues, [], 'Browser reported rendering issues');
  console.log(`Visual check passed. Artifacts: ${output}`);
  void call('Browser.close').catch(() => {});
  await Promise.race([exited, delay(1500)]);
} finally {
  devtools?.close();
  browser?.kill();
  await server?.close();
  await writeFile(join(output, 'report.json'), JSON.stringify({ software, captures, issues }, null, 2));
  assert.equal(dirname(profileDir), tempRoot);
  await rm(profileDir, { recursive: true, force: true, maxRetries: 4 });
}
