/** Точка входа клиента. До запуска React подготавливает модели тайлов и декор регионов. */
import './utils/diagnosticsBootstrap';
import '@/i18n';
import './pwa/runtime';
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './theme/base.css'
import App from './app/App.tsx'
import {syncCssVariables} from '@/theme/cssVariables'
import { ErrorBoundary, ErrorFallback } from '@/ui/common/ErrorBoundary';
import { logger } from '@/utils/logger';
import { loadRequiredTileModels, loadTileDecor } from '@/renderer3d/tiles/tileModelRegistry';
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
  const required = loadRequiredTileModels();
  void loadTileDecor();
  if (RENDER_PARAMS.props.flags.enabled) void loadCityFlagModel().catch(error =>
    logger.warn('assets', 'flag-load-failed', 'Не удалось подготовить флаг', { error }));
  if (loadBollards) void loadRoadBollardModel().catch(error =>
    logger.warn('assets', 'bollard-load-failed', 'Не удалось подготовить дорожный столбик', { error }));
  return required;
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
      <ErrorFallback kind="startup"
        retry={() => window.location.reload()} />
    </main>,
  );
});
