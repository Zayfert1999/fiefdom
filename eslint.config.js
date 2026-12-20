/** Правила TypeScript, React и границы производственных подсистем Fiefdom. */
import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

// Один шаблон для обычных и динамических импортов, включая относительный
// импорт из devtools. Классы символов сохраняют разделители внутри селектора esquery.
const sandboxPath = '^(?:@[/]|(?:[.]{1,2}[/])+)(?:devtools[/])?sandbox(?:[/]|$)'
const sandboxImport = {
  regex: sandboxPath,
  message: 'Подключайте песочницу только в dev-ветке app/App.tsx.',
}

export default defineConfig([
  // Кэш Turbo и результаты визуальных прогонов могут содержать копии исходников.
  globalIgnores(['dist', '**/.turbo/', '**/*.turbo/']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      globals: globals.browser,
    },
    rules: {
      // Приложение изменяет объекты Three.js в анимационных колбэках и синхронизирует
      // интерфейс с внешним игровым состоянием; правила React Compiler этого не учитывают.
      'react-hooks/immutability': 'off',
      'react-hooks/refs': 'off',
      'react-hooks/set-state-in-effect': 'off',
      'react-refresh/only-export-components': 'off',
    },
  },
  {
    files: ['packages/client/src/**/*.{ts,tsx}'],
    ignores: ['packages/client/src/devtools/sandbox/**'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [sandboxImport] }],
    },
  },
  {
    files: ['packages/client/src/**/*.{ts,tsx}'],
    ignores: ['packages/client/src/devtools/sandbox/**', 'packages/client/src/app/App.tsx'],
    rules: {
      'no-restricted-syntax': ['error', {
        selector: `ImportExpression[source.value=/${sandboxPath}/]`,
        message: sandboxImport.message,
      }],
    },
  },
  {
    files: ['packages/client/src/geometry/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}', '**/*.fixture.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [sandboxImport, {
        regex: '^(?:(?:@/|(?:\\.\\./)+)(?:app|renderer3d|ui|state|network|assets|theme)(?:/|$)|(?:react(?:-dom)?|three|@react-three/[^/]+)(?:/|$))',
        message: 'Передавайте в геометрию данные через аргументы. Геометрия не импортирует представления и состояние.',
      }] }],
    },
  },
  {
    files: ['packages/client/src/geometry/math/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [{
        regex: '^(?:@/|\\.\\./|@fiefdom/shared(?:$|/(?!geometry/|prng/))|(?:react(?:-dom)?|three|@react-three/[^/]+)(?:/|$))',
        message: 'Математические функции используют только общие геометрические типы и генератор случайных чисел.',
      }] }],
    },
  },
  {
    files: ['packages/client/src/ui/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [sandboxImport, {
        // HUD обращается к API снимков. Остальные части сцены остаются внутри renderer3d.
        regex: '^(?:@/|(?:\\.\\./)+)renderer3d(?:$|/(?!thumbnails/thumbnailCache$))',
        message: 'Используйте API миниатюр или получайте общие бандлы тайлов из assets/tileGeometry.',
      }] }],
    },
  },
  {
    files: ['packages/shared/src/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [{
        regex: '^(?:@/|@fiefdom/(?:client|server)(?:/|$)|(?:\\.\\./)+(?:client|server)(?:/|$))',
        message: 'Общий пакет не импортирует код клиента или сервера.',
      }] }],
    },
  },
])
