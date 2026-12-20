/** Точка входа клиента. До запуска React подготавливает модели тайлов и декор регионов. */
import './utils/diagnosticsBootstrap';
import './pwa/runtime';
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './theme/base.css'
import App from './app/App.tsx'
import {syncCssVariables} from '@/theme/cssVariables'
import { ErrorBoundary, ErrorFallback } from '@/ui/common/ErrorBoundary';
import { logger } from '@/utils/logger';
import { loadTileModels } from '@/renderer3d/tiles/tileModelRegistry';
import { loadCityFlagModel, loadRoadBollardModel } from '@/renderer3d/models/propModelRegistry';
import { RENDER_PARAMS } from '@/renderer3d/config/renderParams';
import { GEOMETRY_PARAMS } from '@/geometry/config/loadedGeometryParams';
import './app/App.css';

const root = document.getElementById('root')!;
// Дороги, миниатюры и бандлы доски используют один набор метаданных.
// Монтируем приложение после загрузки GLB, чтобы первый бандл уже знал якоря.
// Столбики устанавливаются в камни бордюра.
const loadBollards = GEOMETRY_PARAMS.roadCurbs.enabled && GEOMETRY_PARAMS.roadBollards.enabled;
void Promise.resolve().then(() => {
  syncCssVariables();
  return Promise.all([
    loadTileModels(), RENDER_PARAMS.props.flags.enabled && loadCityFlagModel(),
    loadBollards && loadRoadBollardModel().catch(error =>
      logger.warn('assets', 'bollard-load-failed', 'Не удалось подготовить дорожный столбик', { error })),
  ]);
}).then(() => {
  createRoot(root).render(
    <StrictMode>
      <ErrorBoundary name="App (root)">
        <App />
      </ErrorBoundary>
    </StrictMode>,
  );
}).catch(error => {
  logger.error('app', 'startup-failed', 'Не удалось загрузить приложение', { error, critical: true });
  createRoot(root).render(
    <main className="fief-ui">
      <ErrorFallback name="загрузка игры" message="Не удалось загрузить ресурсы игры."
        retry={() => window.location.reload()} />
    </main>,
  );
});
