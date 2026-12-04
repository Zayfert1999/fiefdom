/** Точка входа клиента. Запускает React после подготовки ресурсов тайлов. */
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './theme/base.css'
import App from './app/App.tsx'
import {syncCssVariables} from '@/theme/cssVariables'
import { ErrorBoundary } from '@/ui/common/ErrorBoundary';
import { loadTileModels } from '@/renderer3d/tiles/tileModelRegistry';
import './app/App.css';

syncCssVariables();

const root = document.getElementById('root')!;
// Дороги, 2D-карточки и бандлы доски используют один набор метаданных.
// Монтируем приложение после загрузки GLB, чтобы первый бандл уже знал якоря.
void loadTileModels().then(() => {
  createRoot(root).render(
    <StrictMode>
      <ErrorBoundary name="App (root)">
        <App />
      </ErrorBoundary>
    </StrictMode>,
  );
}).catch(error => {
  console.error('Ошибка подготовки моделей тайлов', error);
  root.textContent = 'Не удалось загрузить модели тайлов. Обновите страницу, чтобы повторить попытку.';
});
