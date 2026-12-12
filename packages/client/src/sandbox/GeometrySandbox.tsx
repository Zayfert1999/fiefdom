// packages/client/src/sandbox/GeometrySandbox.tsx
// Подключает к предпросмотру общую конфигурацию рендера и волн завершения.
// ============================================
// 🧪 ПЕСОЧНИЦА ГЕОМЕТРИИ ТАЙЛОВ (только dev)
// ============================================
// Оболочка песочницы. Разворачивает определения в экземпляры для всех режимов просмотра.
// Логика живёт рядом:
//   • state/useSandboxParams.ts — параметры геометрии и природных пропсов, операции над ними
//   • На доске дороги проверяются автоматически, принудительное завершение доступно при просмотре тайла
//   • params/ParamsPanel.tsx    — левая панель: сворачиваемые блоки параметров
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
// ============================================
import type { GeometryParams } from '@/geometry/config/geometryParams';
import { useState, useMemo, useCallback, useEffect, useDeferredValue } from 'react';
import { AVAILABLE_COLORS } from '@fiefdom/shared/game/constants';
import { RENDER_PARAMS, parseRenderParams } from '@/renderer3d/config/renderParams';
import { RoadWaveControls, type RoadPreview } from './params/controls/RoadControls';
import { useGameStore } from '@/state/useGameStore';
import { useLiveTiles } from '@/sandbox/state/useLiveTiles';
import { auditTileKey, type AuditPipelineOptions } from '@/geometry/diagnostics/geometryAudit';
import { getTileModel } from '@/renderer3d/tiles/tileModelRegistry';
import styles from '@/ui/common/modal.module.css';
import { GeometryGallery } from './board/GeometryGallery';
import { ParamsPanel } from './params/ParamsPanel';
import { FlagControls } from './params/controls/FlagControls';
import { useSandboxParams } from './state/useSandboxParams';
import { DEFAULT_TILE_LAYERS, type SandboxTileInstance, type SandboxViewMode, type TileLayers } from './types';
import { SandboxTileView } from './view/SandboxTileView';
import { TileToolbar } from './view/TileToolbar';
import { getFeatureFill } from './view/colors';

const VIEW_TABS: ReadonlyArray<readonly [SandboxViewMode, string]> = [
  ['tile', '🔍 Тайл'],
  ['gallery', '🖼 Галерея'],
  ['seams', '🗺 2D доска'],
  ['board3d', '🧱 3D доска'],
];

export const GeometrySandbox = () => {
  const setLobbyScreen = useGameStore((s) => s.setLobbyScreen);
  const definitions = useLiveTiles();

  // ============================================
  // 🎯 ВЫБОР ТАЙЛА И ВКЛАДКА
  // ============================================
  const [selectedTileKey, setSelectedTileKey] = useState('');
  const [viewMode, setViewMode] = useState<SandboxViewMode>('tile');
  const [layers, setLayers] = useState<TileLayers>(DEFAULT_TILE_LAYERS);
  const [renderParams, setRenderParams] = useState(RENDER_PARAMS);
  const [renderError, setRenderError] = useState('');
  const changeRender = (update: (params: typeof RENDER_PARAMS) => typeof RENDER_PARAMS) => {
    try {
      setRenderParams(parseRenderParams(update(renderParams)).params);
      setRenderError('');
    } catch (error) {
      setRenderError(error instanceof Error ? error.message : String(error));
    }
  };
  const [flagColor, setFlagColor] = useState<string>(AVAILABLE_COLORS[0]);
  const [roadCompleted, setRoadCompleted] = useState(false);
  const [roadColors, setRoadColors] = useState<readonly string[]>([AVAILABLE_COLORS[0]]);

  // ============================================
  // 🧬 ГЕНЕРАТИВНАЯ ГЕОМЕТРИЯ
  // ============================================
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
    return instances.map(({ id, features }, instanceIndex) => ({
      id, features, instanceIndex, geometrySeed: `${seed}:${id}:${instanceIndex}`,
    }));
  }, [definitions, deferredSeed]);

  // ============================================
  // 🎛 ПАРАМЕТРЫ ГЕОМЕТРИИ (geometryParams.json)
  // ============================================
  const { params, error: geometryError, savedParams, deferredParams, tileParams, isPending, dirty, actions } = useSandboxParams();
  const roadPreview = useMemo<RoadPreview>(() => ({
    completed: roadCompleted, colors: roadColors,
    render: renderParams.effects.completion.road, bollards: deferredParams.roadBollards,
  }), [roadCompleted, roadColors, renderParams.effects.completion.road, deferredParams.roadBollards]);

  // Галерея и 2D доска считаются теми же настройками, что и одиночный тайл
  const pipeline = useMemo<AuditPipelineOptions & { geometryParams: GeometryParams }>(
    () => ({ geometryParams: tileParams, noiseEnabled, monasteryModel: getTileModel('monastery').metadata }),
    [tileParams, noiseEnabled]
  );

  // ============================================
  // 🔄 ВЕРСИЯ ДЛЯ HOT-RELOAD
  // ============================================
  const [version, setVersion] = useState(0);

  const selectedTile = useMemo(
    () => tiles.find(tile => auditTileKey(tile.id, tile.instanceIndex) === selectedTileKey) ?? tiles[0] ?? null,
    [selectedTileKey, tiles]
  );
  const tileKey = selectedTile ? auditTileKey(selectedTile.id, selectedTile.instanceIndex) : '';
  const setSeedOverride = useCallback((value: string) => {
    setSeedOverrides(previous => ({ ...previous, [tileKey]: value }));
  }, [tileKey, setSeedOverrides]);

  // ============================================
  // 🧪 ЛОГИ И СИНХРОНИЗАЦИЯ
  // ============================================
  useEffect(() => {
    console.log('🧪 [Sandbox] Компонент смонтирован');
    return () => { console.log('🧪 [Sandbox] Компонент размонтирован'); };
  }, []);

  useEffect(() => {
    setVersion((v) => v + 1);
  }, [definitions]);

  // ============================================
  // 🖱️ ХЕНДЛЕРЫ
  // ============================================
  const handleTileClick = useCallback((id: string) => {
    setSelectedTileKey(id);
    console.log(`🧪 [Sandbox] Выбран тайл: ${id}`);
  }, []);

  const handleOpenFromGallery = useCallback((id: string) => {
    setSelectedTileKey(id);
    setViewMode('tile');
    console.log(`🧪 [Sandbox] Открыт из галереи: ${id}`);
  }, []);

  const handleToggleLayer = useCallback((key: keyof TileLayers, value: boolean) => {
    setLayers((prev) => ({ ...prev, [key]: value }));
  }, []);

  const handleClose = useCallback(() => {
    console.log('🔙 [Sandbox] Закрытие песочницы');
    setLobbyScreen('modeSelect');
  }, [setLobbyScreen]);

  return (
    <div className={styles.modalOverlay} onClick={handleClose}>
      <div
        className={styles.modalCard}
        onClick={(e) => e.stopPropagation()}
        style={{ width: '95vw', height: '95vh', maxWidth: '95vw', maxHeight: '95vh', display: 'flex', flexDirection: 'column' }}
      >
        {/* Заголовок */}
        <div className={styles.modalHeader}>
          <div style={{ width: 36 }} />
          <h2 className={styles.modalTitle}>
            🧪 Песочница геометрии
            {version > 1 && (
              <span style={{ marginLeft: 8, fontSize: 11, color: '#4ade80', fontWeight: 400 }}>⟳v{version}</span>
            )}
          </h2>
          <button className={styles.modalCloseBtn} onClick={handleClose} aria-label="Закрыть">×</button>
        </div>

        {/* Тело */}
        <div style={{ display: 'flex', gap: 16, flex: 1, minHeight: 0 }}>
          {/* 🎛 ЛЕВАЯ ПАНЕЛЬ */}
          <ParamsPanel
            flagControls={<>
              {geometryError && <p role="alert">{geometryError}</p>}
              {renderError && <p role="alert">{renderError}</p>}
              <FlagControls params={renderParams} onChange={next => changeRender(() => next)}
              color={flagColor} onColorChange={setFlagColor} />
            </>}
            roadControls={<RoadWaveControls preview={roadPreview}
              onRender={patch => changeRender(current => ({ ...current, effects: { completion: { ...current.effects.completion, road: { ...current.effects.completion.road, ...patch } } } }))}
              onCompleted={viewMode === 'tile' ? setRoadCompleted : undefined} onColors={setRoadColors} />}
            params={params}
            renderParams={renderParams}
            onRender={changeRender}
            savedParams={savedParams}
            dirty={dirty}
            actions={actions}
            tiles={definitions}
            selectedTile={selectedTile}
            noiseEnabled={noiseEnabled}
            onNoiseEnabledChange={setNoiseEnabled}
            sandboxSeed={sandboxSeed}
            onSandboxSeedChange={setSandboxSeed}
            seedOverride={seedOverrides[tileKey] ?? ''}
            onSeedOverrideChange={setSeedOverride}
          />

          {/* 🖼 ПРАВАЯ ЧАСТЬ */}
          <div style={{ flex: 1, minWidth: 320, overflow: 'auto', paddingLeft: 8 }}>
            {/* Режим просмотра */}
            <div style={{ display: 'flex', gap: 6, marginBottom: 12 }}>
              {VIEW_TABS.map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setViewMode(mode)}
                  style={{
                    background: viewMode === mode ? '#2563eb' : '#111827',
                    color: '#e5e7eb',
                    border: '1px solid #374151',
                    borderRadius: 6,
                    padding: '6px 14px',
                    fontSize: 13,
                    cursor: 'pointer',
                  }}
                >
                  {label}
                </button>
              ))}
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
      </div>
    </div>
  );
};
