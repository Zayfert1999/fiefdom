/** E2E запускает игровые сервисы на выделенных локальных портах и сохраняет артефакты ошибок. */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

const root = fileURLToPath(new URL('../..', import.meta.url));
const client = 'http://127.0.0.1:5187';
const server = 'http://127.0.0.1:3017';
const localBrowsers = fileURLToPath(new URL('../../node_modules/.playwright', import.meta.url));
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && existsSync(localBrowsers)) {
  process.env.PLAYWRIGHT_BROWSERS_PATH = localBrowsers;
}

export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: '**/*.e2e.mjs',
  // Трассировки содержат HTML. Вне корня Vite они не перезагружают соседний визуальный стенд.
  outputDir: '../../node_modules/.cache/fiefdom-e2e',
  workers: 1,
  reporter: 'dot',
  timeout: 60_000,
  expect: { timeout: 12_000 },
  use: {
    baseURL: client,
    locale: 'ru-RU',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] },
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
  webServer: [
    {
      command: 'pnpm --filter @fiefdom/server exec tsx tests/e2eServer.ts',
      cwd: root,
      url: `${server}/health`,
      env: { PORT: '3017', CORS_ORIGINS: client },
    },
    {
      command: 'pnpm --filter @fiefdom/client exec vite --host 127.0.0.1 --port 5187 --strictPort',
      cwd: root,
      url: client,
      env: { VITE_SERVER_URL: server },
    },
  ],
});
