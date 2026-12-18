/** Точка входа клиента. До запуска React подготавливает модели тайлов и декор регионов. */
import './pwa/runtime';
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './theme/base.css'
import App from './app/App.tsx'
import {syncCssVariables} from '@/theme/cssVariables'
import { ErrorBoundary } from '@/ui/common/ErrorBoundary';
import { Button } from '@/ui/common/Button';
import { loadTileModels } from '@/renderer3d/tiles/tileModelRegistry';
import { loadCityFlagModel, loadRoadBollardModel } from '@/renderer3d/models/propModelRegistry';
import { RENDER_PARAMS } from '@/renderer3d/config/renderParams';
import { GEOMETRY_PARAMS } from '@/geometry/config/loadedGeometryParams';
import './app/App.css';

syncCssVariables();

const root = document.getElementById('root')!;
// Дороги, миниатюры и бандлы доски используют один набор метаданных.
// Монтируем приложение после загрузки GLB, чтобы первый бандл уже знал якоря.
// Столбики устанавливаются в камни бордюра.
const loadBollards = GEOMETRY_PARAMS.roadCurbs.enabled && GEOMETRY_PARAMS.roadBollards.enabled;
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
  createRoot(root).render(
    <main className="fief-ui">
      <p role="alert">Не удалось загрузить модели. Для первого запуска подключитесь к интернету.</p>
      <Button onClick={() => window.location.reload()}>Повторить загрузку</Button>
    </main>,
  );
});
