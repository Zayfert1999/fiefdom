/** Точка входа клиента. До запуска React подготавливает модели тайлов и декор регионов. */
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './theme/base.css'
import App from './app/App.tsx'
import {syncCssVariables} from '@/theme/cssVariables'
import { ErrorBoundary } from '@/ui/common/ErrorBoundary';
import { loadTileModels } from '@/renderer3d/tiles/tileModelRegistry';
import { loadCityFlagModel, loadRoadBollardModel } from '@/renderer3d/models/propModelRegistry';
import { RENDER_PARAMS } from '@/renderer3d/config/renderParams';
import { GEOMETRY_PARAMS } from '@/geometry/config/loadedGeometryParams';
import './app/App.css';

syncCssVariables();

const root = document.getElementById('root')!;
// Дороги, 2D-карточки и бандлы доски используют один набор метаданных.
// Монтируем приложение после загрузки GLB, чтобы первый бандл уже знал якоря.
const loadBollards = RENDER_PARAMS.effects.completion.road.enabled && RENDER_PARAMS.effects.completion.road.bollards &&
  GEOMETRY_PARAMS.roadCurbs.enabled && GEOMETRY_PARAMS.roadBollards.enabled;
void Promise.all([
  loadTileModels(), RENDER_PARAMS.props.flags.enabled && loadCityFlagModel(),
  loadBollards && loadRoadBollardModel().catch(error => console.error('Ошибка подготовки дорожного столбика', error)),
]).then(() => {
  createRoot(root).render(
    <StrictMode>
      <ErrorBoundary name="App (root)">
        <App />
      </ErrorBoundary>
    </StrictMode>,
  );
}).catch(error => {
  console.error('Ошибка подготовки моделей', error);
  root.textContent = 'Не удалось загрузить модели. Обновите страницу, чтобы повторить попытку.';
});
