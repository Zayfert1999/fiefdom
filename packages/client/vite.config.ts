/** Сборка клиента, прокси сервера и сохранение отдельных пресетов геометрии и рендера в dev. */
import { defineConfig, normalizePath, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import svgr from 'vite-plugin-svgr';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, URL } from 'node:url';

// 💾 DEV-ЭНДПОИНТЫ: ЗАПИСЬ ПАРАМЕТРОВ ПЕСОЧНИЦЫ
// Каждый маршрут сохраняет свой файл. На preview песочница предлагает скачать JSON.
//
// Защита: пути заданы в конфиге, тело ограничено,
// запросы с чужого Origin отклоняются, содержимое должно быть валидным JSON
// и пройти тот же валидатор, что при загрузке в игре или песочнице.
const PARAMS_MAX_BYTES = 256 * 1024;

function paramsSavePlugin(route: string, file: string, modulePath: string, parser: string): Plugin {
  const filePath = fileURLToPath(new URL(`./${file}`, import.meta.url));
  return {
    name: `fiefdom-save-${route.slice(3)}`,
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(route, (req, res) => {
        const reply = (status: number, body: Record<string, unknown>) => {
          res.statusCode = status;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify(body));
        };

        if (req.method !== 'POST') return reply(405, { error: 'Только POST' });

        // Запросы с чужого сайта отклоняем
        const origin = req.headers.origin;
        if (origin && new URL(origin).host !== req.headers.host) {
          return reply(403, { error: 'Чужой Origin' });
        }

        const chunks: Buffer[] = [];
        let size = 0;
        let rejected = false;

        req.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > PARAMS_MAX_BYTES) {
            rejected = true;
            reply(413, { error: 'Слишком большой файл' });
            req.destroy();
            return;
          }
          chunks.push(chunk);
        });

        req.on('end', async () => {
          if (rejected) return;
          try {
            const text = Buffer.concat(chunks).toString('utf-8');
            const data: unknown = JSON.parse(text);

            const config = await server.ssrLoadModule(modulePath);
            config[parser](data);

            // Сохраняем перевод строк, который уже используется в файле (в репозитории CRLF)
            const existing = fs.existsSync(filePath)
              ? fs.readFileSync(filePath, 'utf-8')
              : '';
            const eol = existing.includes('\r\n') ? '\r\n' : '\n';
            const output = text.replace(/\r?\n/g, eol);

            // Запись через временный файл, чтобы не оставить обрубок при сбое
            const temp = `${filePath}.tmp`;
            fs.writeFileSync(temp, output, 'utf-8');
            fs.renameSync(temp, filePath);

            reply(200, { ok: true, file, bytes: output.length });
          } catch (error) {
            reply(400, { error: error instanceof Error ? error.message : 'Не удалось сохранить' });
          }
        });
      });
    },
  };
}

// 🌟 Base path для GitHub Pages:
// В CI (GitHub Actions) используем имя репозитория из переменной
// Локально — обычный '/'
const base = process.env.GITHUB_ACTIONS
  ? `/${process.env.GITHUB_REPOSITORY?.split('/')[1] ?? ''}/`
  : '/';
const buildSha = process.env.GITHUB_SHA ?? spawnSync('git', ['rev-parse', 'HEAD'], {
  cwd: fileURLToPath(new URL('../..', import.meta.url)), encoding: 'utf8', windowsHide: true,
}).stdout?.trim();

export default defineConfig({
  base,
  define: { 'import.meta.env.VITE_BUILD_SHA': JSON.stringify(buildSha || null) },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            // Выносим общее ядро Three.js из входного чанка клиента.
            { name: 'three-core', test: /\/node_modules\/three\/build\/three\.core\.js$/ },
          ],
        },
      },
    },
  },
  plugins: [
    react(),
    svgr(),
    {
      name: 'fiefdom-live-sandbox-content',
      apply: 'serve',
      hotUpdate({ file, type }) {
        const contentDir = normalizePath(fileURLToPath(new URL('../shared/src/content/expansions/', import.meta.url)));
        // Песочница сама читает обновлённый JSON через fetch. HMR этого файла
        // мог бы перезагрузить клиент и прервать партию с уже разрешённым составом.
        if (type === 'update' && file.startsWith(contentDir) && file.endsWith('.json')) return [];
      },
    },
    paramsSavePlugin('/__geometry-params', 'src/geometry/config/geometryParams.json',
      '/src/geometry/config/geometryParams.ts', 'parseGeometryParams'),
    paramsSavePlugin('/__render-params', 'src/renderer3d/config/renderParams.json',
      '/src/renderer3d/config/renderParams.ts', 'parseRenderParams'),
  ],
  resolve: {
    alias: {
      // 🌟 Используем fileURLToPath вместо __dirname
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/socket.io': {
        target: 'http://localhost:3001',
        ws: true,
        changeOrigin: true,
      },
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
    },
  },
});
