// Подключает к предпросмотру общую конфигурацию рендера и волн завершения.
// 🧪 ПЕСОЧНИЦА ГЕОМЕТРИИ ТАЙЛОВ (только dev)
// Оболочка песочницы. Разворачивает определения в экземпляры для всех режимов просмотра.
// Логика живёт рядом:
//   • state/useSandboxParams.ts — параметры геометрии и природных пропсов, операции над ними
//   • На доске дороги проверяются автоматически, принудительное завершение доступно при просмотре тайла
//   • params/ParamsPanel.tsx    — правая панель с группами выбранной категории
//   • view/                     — вкладка «Тайл»: 2D схема, 3D, диагностика, слои
//   • board/                    — вкладки «Галерея», «2D доска», «3D доска»
//
// Правая часть, четыре режима:
//   • «Тайл»     — один тайл (2D + 3D), выбор тайла, слои и легенда, список проблем
//   • «Галерея»  — все тайлы сеткой с метриками
//   • «2D доска» — случайная доска, подсветка несовпадений на стыках
//   • «3D доска» — та же доска в 3D (инстансинг, тени, пикинг клеток)
//
// 💾 Геометрия и настройки рендера сохраняются в отдельных JSON через dev-сервер Vite
//    (см. vite.config.ts). В прод-сборку песочница не попадает: App.tsx
//    подключает её только при import.meta.env.DEV.
import type { GeometryParams } from '@/geometry/config/geometryParams';
import { useState, useMemo, useCallback, useEffect, useDeferredValue } from 'react';
import { AVAILABLE_COLORS } from '@fiefdom/shared/game/constants';
import { RENDER_PARAMS, parseRenderParams, type VisualParams } from '@/renderer3d/config/renderParams';
import { BoardVisualOverridesContext } from '@/renderer3d/board/BoardCanvas';
import { createShadowInvalidation } from '@/renderer3d/lighting/shadowInvalidation';
import { VisualEffectsControls } from './params/controls/VisualEffectsControls';
import { paramsDiffer } from './params/ParamGroup';
import { RoadWaveControls, type RoadPreview } from './params/controls/RoadControls';
import { useGameStore } from '@/state/useGameStore';
import { useLiveTiles } from '@/devtools/sandbox/state/useLiveTiles';
import { auditTileKey, type AuditPipelineOptions } from '@/geometry/diagnostics/geometryAudit';
import { getTileModel } from '@/renderer3d/tiles/tileModelRegistry';
import workspace from './workspace.module.css';
import styles from '@/ui/common/modal.module.css';
import { GeometryGallery } from './board/GeometryGallery';
import { ParamsPanel, categories, type Category } from './params/ParamsPanel';
import { FlagControls } from './params/controls/FlagControls';
import { useSandboxParams } from './state/useSandboxParams';
import { DEFAULT_TILE_LAYERS, type SandboxTileInstance, type SandboxViewMode, type TileLayers } from './types';
import { SandboxTileView } from './view/SandboxTileView';
import { TileToolbar } from './view/TileToolbar';
import { getFeatureFill } from './view/colors';



const VIEW_TABS: ReadonlyArray<readonly [SandboxViewMode, string]> = [
  ['tile', 'Тайл'],
  ['gallery', 'Галерея'],
  ['seams', 'Доска'],
];

export const GeometrySandbox = () => {
  const setLobbyScreen = useGameStore((s) => s.setLobbyScreen);
  const definitions = useLiveTiles();
  const [cityDepths, setCityDepths] = useState<ReadonlyMap<string, number>>(new Map());
  const setCityDepth = (tileId: string, featureId: string, depth: number | undefined) => {
    setCityDepths(previous => {
      const next = new Map(previous);
      const key = JSON.stringify([tileId, featureId]);
      if (depth === undefined) next.delete(key);
      else next.set(key, depth);
      return next;
    });
  };

  // 🎯 ВЫБОР ТАЙЛА И ВКЛАДКА
  const [selectedTileKey, setSelectedTileKey] = useState('');
  const [category, setCategory] = useState<Category>("all");
  const [viewMode, setViewMode] = useState<SandboxViewMode>('tile');
  const [layers, setLayers] = useState<TileLayers>(DEFAULT_TILE_LAYERS);
  const [renderParams, setRenderParams] = useState(RENDER_PARAMS);
  const [savedRenderParams, setSavedRenderParams] = useState(RENDER_PARAMS);
  const renderDirty = paramsDiffer(renderParams, savedRenderParams);
  const [dynamicShadows, setDynamicShadows] = useState(true);
  const [cacheShadows, setCacheShadows] = useState(true);
  const [showContactSamples, setShowContactSamples] = useState(false);
  const [shadowDiagnostics] = useState(createShadowInvalidation);
  const [aoMask, setAOMask] = useState(false);
  const [renderError, setRenderError] = useState('');
  const changeRender = (update: (params: typeof RENDER_PARAMS) => typeof RENDER_PARAMS) => {
    try {
      setRenderParams(parseRenderParams(update(renderParams)).params);
      setRenderError('');
    } catch (error) {
      setRenderError(error instanceof Error ? error.message : String(error));
    }
  };
  const changeVisual = (visual: VisualParams) => {
    const { fieldShading, modelGradient, ambientOcclusion, unitContactShadows, vignette } = visual;
    changeRender(current => ({ ...current, fieldShading, modelGradient, ambientOcclusion, unitContactShadows, vignette }));
  };
  const [flagColor, setFlagColor] = useState<string>(AVAILABLE_COLORS[0]);
  const [roadCompleted, setRoadCompleted] = useState(false);
  const [roadColors, setRoadColors] = useState<readonly string[]>([AVAILABLE_COLORS[0]]);

  // 🧬 ГЕНЕРАТИВНАЯ ГЕОМЕТРИЯ
  const [sandboxSeed, setSandboxSeed] = useState('sandbox');
  const [seedOverrides, setSeedOverrides] = useState<Readonly<Record<string, string>>>({});
  const [noiseEnabled, setNoiseEnabled] = useState(true);
  const deferredSeed = useDeferredValue(sandboxSeed);
  const deferredOverrides = useDeferredValue(seedOverrides);

  const tiles = useMemo<readonly SandboxTileInstance[]>(() => {
    // Индекс берётся из полного списка экземпляров. Галерея, фильтры и
    // построитель доски получают готовые экземпляры с теми же индексами.
    const instances = definitions.flatMap(tile => Array.from({ length: tile.quantity }, () => tile));
    const seed = deferredSeed.trim() || 'sandbox';
    return instances.map(({ id, features, garden }, instanceIndex) => ({
      id, garden, instanceIndex,
      features: features.map(feature => {
        const depth = cityDepths.get(JSON.stringify([id, feature.id]));
        return depth === undefined ? feature : { ...feature, depth };
      }),
      geometrySeed: `${seed}:${id}:${instanceIndex}`,
    }));
  }, [definitions, deferredSeed, cityDepths]);

  // 🎛 ПАРАМЕТРЫ ГЕОМЕТРИИ (geometryParams.json)
  const { params, error: geometryError, savedParams, deferredParams, tileParams, isPending, dirty, actions } = useSandboxParams();
  const roadPreview = useMemo<RoadPreview>(() => ({
    completed: roadCompleted, colors: roadColors,
    render: renderParams.effects.completion.road, bollards: deferredParams.roadBollards,
  }), [roadCompleted, roadColors, renderParams.effects.completion.road, deferredParams.roadBollards]);

  // Галерея и 2D доска считаются теми же настройками, что и одиночный тайл
  const pipeline = useMemo<AuditPipelineOptions & { geometryParams: GeometryParams }>(
    () => ({
      geometryParams: tileParams,
      noiseEnabled,
      monasteryModel: getTileModel('monastery').metadata,
      gardenBounds: getTileModel('garden').metadata.bounds,
    }),
    [tileParams, noiseEnabled]
  );

  // 🔄 ВЕРСИЯ ДЛЯ HOT-RELOAD
  const [version, setVersion] = useState(0);

  const selectedTile = useMemo(
    () => tiles.find(tile => auditTileKey(tile.id, tile.instanceIndex) === selectedTileKey) ?? tiles[0] ?? null,
    [selectedTileKey, tiles]
  );
  const tileKey = selectedTile ? auditTileKey(selectedTile.id, selectedTile.instanceIndex) : '';
  const setSeedOverride = useCallback((value: string) => {
    setSeedOverrides(previous => ({ ...previous, [tileKey]: value }));
  }, [tileKey, setSeedOverrides]);

  // СИНХРОНИЗАЦИЯ
  useEffect(() => {
    setVersion((v) => v + 1);
  }, [definitions]);

  // 🖱️ ХЕНДЛЕРЫ
  const handleTileClick = useCallback((id: string) => {
    setSelectedTileKey(id);
  }, []);

  const handleOpenFromGallery = useCallback((id: string) => {
    setSelectedTileKey(id);
    setViewMode('tile');
  }, []);

  const handleToggleLayer = useCallback((key: keyof TileLayers, value: boolean) => {
    setLayers((prev) => ({ ...prev, [key]: value }));
  }, []);

  const handleClose = useCallback(() => {
    setLobbyScreen('modeSelect');
  }, [setLobbyScreen]);

  return (
    <BoardVisualOverridesContext.Provider value={{
      params: renderParams, dynamicShadows, aoMask, cacheShadows, shadowDiagnostics, showContactSamples,
    }}>
    <div className={`fief-ui ${styles.modalOverlay}`} onClick={handleClose}>
      <div
        className={`${styles.modalCard} ${workspace.workspace}`} data-geometry-workspace
        onClick={(e) => e.stopPropagation()}
      >
        {/* Заголовок */}
        <div className={styles.modalHeader}>
          <div style={{ width: 36 }} />
          <h2 className={styles.modalTitle}>
            Geometry Lab
            {version > 1 && (
              <span style={{ marginLeft: 8, fontSize: 11, color: '#4ade80', fontWeight: 400 }}>⟳v{version}</span>
            )}
          </h2>
          <button className={styles.modalCloseBtn} onClick={handleClose} aria-label="Закрыть">×</button>
        </div>

        {/* Тело */}
        <div className={workspace.columns}>
          <details className={workspace.categories} open>
            <summary>Категории</summary>
            <nav aria-label="Категории параметров">
              {categories.map(([id, label]) => (
                <button key={id} aria-pressed={category === id} onClick={event => {
                  setCategory(id);
                  const panel = event.currentTarget.closest('[data-geometry-workspace]')
                    ?.querySelector<HTMLDetailsElement>('[data-parameters]');
                  if (panel) { panel.open = true; panel.scrollTop = 0; }
                }}>{label}</button>
              ))}
            </nav>
          </details>
          {/* Панель параметров доступна рядом со сценой. */}
          <details className={workspace.parameters} data-parameters open><summary>Параметры</summary>
              {geometryError && <p role="alert">{geometryError}</p>}
              {renderError && <p role="alert">{renderError}</p>}
          <ParamsPanel category={category}
            visualControls={<VisualEffectsControls params={renderParams} saved={savedRenderParams} onChange={changeVisual} shadows={dynamicShadows}
              onShadows={setDynamicShadows} mask={aoMask} onMask={setAOMask}
              cacheShadows={cacheShadows} onCacheShadows={setCacheShadows} diagnostics={shadowDiagnostics}
              samples={showContactSamples} onSamples={setShowContactSamples} />}
            flagControls={<FlagControls params={renderParams} onChange={next => changeRender(() => next)}
              color={flagColor} onColorChange={setFlagColor} />}
            roadControls={<RoadWaveControls preview={roadPreview}
              onRender={patch => changeRender(current => ({ ...current, effects: { ...current.effects, completion: { ...current.effects.completion, road: { ...current.effects.completion.road, ...patch } } } }))}
              onCompleted={viewMode === 'tile' ? setRoadCompleted : undefined} onColors={setRoadColors} />}
            params={params}
            renderParams={renderParams}
            savedRenderParams={savedRenderParams}
            onRenderSaved={setSavedRenderParams}
            renderDirty={renderDirty}
            onRender={changeRender}
            savedParams={savedParams}
            dirty={dirty}
            actions={actions}
            tiles={definitions}
            selectedTile={selectedTile}
            onCityDepth={setCityDepth}
            noiseEnabled={noiseEnabled}
            onNoiseEnabledChange={setNoiseEnabled}
            sandboxSeed={sandboxSeed}
            onSandboxSeedChange={setSandboxSeed}
            seedOverride={seedOverrides[tileKey] ?? ''}
            onSeedOverrideChange={setSeedOverride}
          />

          </details>
          <div className={workspace.viewport}>
            {/* Режим просмотра */}
            <div className={workspace.tabs}>
              {VIEW_TABS.map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={mode === viewMode || (mode === 'seams' && viewMode === 'board3d')}
                  onClick={() => setViewMode(mode)}
                >
                  {label}
                </button>
              ))}
              {(viewMode === 'seams' || viewMode === 'board3d') && (
                <div role="group" aria-label="Вид доски">
                  <button type="button" aria-pressed={viewMode === 'seams'} onClick={() => setViewMode('seams')}>2D доска</button>
                  <button type="button" aria-pressed={viewMode === 'board3d'} onClick={() => setViewMode('board3d')}>3D доска</button>
                </div>
              )}
            </div>

            {/* 🔍 Инструменты вкладки «Тайл»: выбор тайла, слои, легенда */}
            {viewMode === 'tile' && (
              <TileToolbar
                tiles={tiles}
                selectedTileKey={tileKey}
                onSelectTile={handleTileClick}
                layers={layers}
                onToggleLayer={handleToggleLayer}
              />
            )}

            {viewMode !== 'tile' ? (
              <GeometryGallery
                natureParams={deferredParams}
                mode={viewMode}
                tiles={tiles}
                pipeline={pipeline}
                seedOverrides={deferredOverrides}
                selectedTileId={selectedTile?.id}
                isPending={isPending || sandboxSeed !== deferredSeed || seedOverrides !== deferredOverrides}
                meshParams={tileParams.mesh}
                wallParams={deferredParams.walls}
                flagParams={renderParams.props.flags}
                completionParams={renderParams.effects.completion}
                townRoadStyle={renderParams.materials.townRoads}
                flagColor={flagColor}
                roadPreview={roadPreview}
                townParams={deferredParams.town}
                onOpenTile={handleOpenFromGallery}
              />
            ) : selectedTile ? (
              <>
                <div key={version} style={{ display: 'flex', justifyContent: 'center' }}>
                  <SandboxTileView
                    natureParams={deferredParams}
                    tile={selectedTile}
                    size={360}
                    layers={layers}
                    seedOverride={deferredOverrides[tileKey]}
                    noiseEnabled={noiseEnabled}
                    params={tileParams}
                    roadPreview={roadPreview}
                  />
                </div>
                <div style={{ marginTop: 12, fontSize: 12, color: '#aaa' }}>
                  <p style={{ margin: '4px 0', color: '#fff', fontWeight: 600 }}>
                    {tileKey}
                  </p>
                  {selectedTile.features.map((feat) => {
                    return (
                      <p key={feat.id} style={{ margin: '2px 0' }}>
                        <span style={{ color: getFeatureFill(feat) }}>● {feat.id}</span>
                        {' · '}{feat.type}
                        {feat.ports.length > 0 && (
                          <>{' · ports: ['}{feat.ports.join(', ')}{']'}</>
                        )}
                      </p>
                    );
                  })}
                </div>
              </>
            ) : (
              <div style={{ color: '#888', fontSize: 14, padding: 24, textAlign: 'center' }}>
                Нет выбранных тайлов
              </div>
            )}
          </div>
        </div>
        <footer className={workspace.status} role="status">
          {geometryError || renderError || (isPending ? 'Перестроение геометрии…'
            : dirty || renderDirty ? 'Параметры изменены' : 'Параметры сохранены')}
        </footer>
      </div>
    </div>
    </BoardVisualOverridesContext.Provider>
  );
};
