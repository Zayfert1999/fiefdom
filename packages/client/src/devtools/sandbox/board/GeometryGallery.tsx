// packages/client/src/devtools/sandbox/board/GeometryGallery.tsx
// Галерея, проверка стыков и запуск эффектов завершения на 3D-доске.
// ============================================
// 🖼 ГАЛЕРЕЯ ТАЙЛОВ И ДОСКА ШВОВ
// ============================================
// Три режима поверх текущих параметров песочницы:
//   • gallery — экземпляры тайлов сеткой, с фильтром по типу и метриками аудита
//   • seams   — случайная доска из совпадающих по портам тайлов;
//               места, где тип поверхности на стыке не сходится,
//               подсвечены красным
//   • board3d — та же доска в 3D (Board3D): тени, пикинг клеток и предпросмотр флагов;
//   • настройки размещения природных пропсов поступают отдельно от аудита контуров;
//               одна кнопка запускает рост стен, застройки и преобразование каждой замкнутой дороги
//
// Любое движение ползунка в левой панели пересчитывает всё сразу —
// видно, как параметр влияет на ВСЕ тайлы, а не на один.
// ============================================
import type { RenderParams } from '@/renderer3d/config/renderParams';
import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { meshChecks } from './seamMeshes';
import {
  auditSeams,
  auditTile,
  auditTileKey,
  formatAuditReport,
  generateSeamBoard,
  summarizeAudits,
  type AuditPipelineOptions,
  type AuditTile,
  type SeamReport,
  type TileAudit,
} from '@/geometry/diagnostics/geometryAudit';
import { buildTileBundle, type MeshParams, type TileBundle } from '@/geometry/tile/tileMesh';
import { buildCityRegions, getCityRefs, type CityRegionTile } from '@/geometry/city/cityRegions';
import type { WallParams } from '@/geometry/city/walls/wallParams';
import type { CompletionRenderParams, FlagParams } from '@/renderer3d/config/renderParams';
import type { TownParams } from '@/geometry/city/town/townParams';
import { Board3D, type BoardAuditMeshes, type Board3DHover, type BoardPlacement, type BoardTownInfo, type BoardWallsInfo } from './Board3D';
import { TileGeometryLayers } from './TileGeometryLayers';
import { RegionManager } from '@fiefdom/shared/game/regionManager';
import { applyTileToBoardAndRM } from '@fiefdom/shared/game/tileUtils';
import type { PlacedTile } from '@fiefdom/shared/game/types';
import { collectRoadRegions, type BoardRoad } from '@/renderer3d/roads/boardRoads';
import { pickRoadWaveSources } from './roadAnimation';
import type { RoadPreview } from '../params/controls/RoadControls';
import type { GeometryParams } from '@/geometry/config/geometryParams';

// ============================================
// 🎨 СТИЛИ
// ============================================
const COLOR_ERROR = '#ef4444';
const COLOR_WARN = '#f59e0b';
const COLOR_OK = '#22c55e';

const fieldStyle: CSSProperties = {
  background: 'var(--ui-background)',
  color: 'var(--ui-text)',
  border: '1px solid var(--ui-border)',
  borderRadius: 4,
  padding: '3px 6px',
  fontSize: 12,
};

const buttonStyle: CSSProperties = { ...fieldStyle, cursor: 'pointer', padding: '4px 10px' };

const statusColor = (audit: TileAudit): string =>
  audit.errorCount > 0 ? COLOR_ERROR : audit.warnCount > 0 ? COLOR_WARN : COLOR_OK;

const copyText = (text: string): void => {
  console.log(text);
  void navigator.clipboard?.writeText(text);
};

// ============================================
// 🧩 ГЛАВНЫЙ КОМПОНЕНТ
// ============================================
interface GeometryGalleryProps {
  natureParams: GeometryParams;
  flagParams: FlagParams;
  completionParams: CompletionRenderParams;
  townRoadStyle?: RenderParams['materials']['townRoads'];
  flagColor: string;
  roadPreview: Omit<RoadPreview, 'completed'>;
  mode: 'gallery' | 'seams' | 'board3d';
  tiles: readonly AuditTile[];
  /** Должен быть мемоизирован снаружи, иначе всё пересчитывается каждый рендер */
  pipeline: AuditPipelineOptions & { geometryParams: GeometryParams };
  seedOverrides: Readonly<Record<string, string>>;
  selectedTileId?: string;
  /** Параметры отстают от ползунков (useDeferredValue) */
  isPending?: boolean;
  /** Параметры меша для 3D (высоты, нормали, стены) */
  meshParams: MeshParams;
  /** Параметры городских стен для 3D-доски */
  wallParams?: WallParams;
  /** Параметры застройки городов для 3D-доски */
  townParams?: TownParams;
  onOpenTile: (tileId: string) => void;
}

export const GeometryGallery = ({
  natureParams,
  mode,
  tiles,
  pipeline,
  seedOverrides,
  selectedTileId,
  isPending = false,
  meshParams,
  wallParams,
  flagParams,
  completionParams,
  townRoadStyle,
  flagColor,
  roadPreview,
  townParams,
  onOpenTile,
}: GeometryGalleryProps) => {
  const audits = useMemo(() => tiles.map(tile => auditTile(tile, {
    ...pipeline, seedOverride: seedOverrides[auditTileKey(tile.id, tile.instanceIndex)],
  })), [tiles, pipeline, seedOverrides]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {/* Место под индикатор занято всегда: иначе строка то появляется, то исчезает, и всё, что ниже
          (в том числе 3D-окно), прыгает на её высоту при каждом пересчёте */}
      <div style={{ color: '#9ca3af', fontSize: 12, height: 18, lineHeight: '18px', visibility: isPending ? 'visible' : 'hidden' }}>
        ⏳ Пересчёт…
      </div>
      {mode === 'gallery' ? (
        <GalleryGrid
          audits={audits}
          selectedTileId={selectedTileId}
          spotRadius={pipeline.geometryParams.spots.meepleRadius}
          onOpenTile={onOpenTile}
        />
      ) : (
        <SeamBoard
          natureParams={natureParams}
          tiles={tiles}
          audits={audits}
          view3d={mode === 'board3d'}
          meshParams={meshParams}
          wallParams={wallParams}
          flagParams={flagParams}
          completionParams={completionParams}
          townRoadStyle={townRoadStyle}
          flagColor={flagColor}
          roadPreview={roadPreview}
          roadCurbs={pipeline.geometryParams?.roadCurbs}
          roadWidth={pipeline.geometryParams?.shapes.road.width}
          townParams={townParams}
          onOpenTile={onOpenTile}
        />
      )}
    </div>
  );
};

// ============================================
// 🖼 СЕТКА ТАЙЛОВ
// ============================================
interface GalleryGridProps {
  audits: readonly TileAudit[];
  selectedTileId?: string;
  /** Радиус фигурки мипла для кружков спотов */
  spotRadius: number;
  onOpenTile: (tileId: string) => void;
}

const GalleryGrid = ({ audits, selectedTileId, spotRadius, onOpenTile }: GalleryGridProps) => {
  const [onlyProblems, setOnlyProblems] = useState(false);
  const [onlySelectedType, setOnlySelectedType] = useState(false);
  const [cellSize, setCellSize] = useState(190);
  const [showVertices, setShowVertices] = useState(false);
  const [showSpots, setShowSpots] = useState(true);

  const summary = useMemo(() => summarizeAudits(audits), [audits]);

  const visible = useMemo(() => {
    const list = audits.filter(audit => (!onlyProblems || audit.issues.length > 0)
      && (!onlySelectedType || audit.tileId === selectedTileId));
    // Сначала самые проблемные
    return list.sort((a, b) => b.errorCount - a.errorCount || b.warnCount - a.warnCount);
  }, [audits, onlyProblems, onlySelectedType, selectedTileId]);

  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14, fontSize: 12, color: 'var(--ui-text-muted)' }}>
        <span>Тайлов: <b>{summary.tiles}</b></span>
        <span style={{ color: summary.tilesWithErrors > 0 ? COLOR_ERROR : COLOR_OK }}>
          С ошибками: <b>{summary.tilesWithErrors}</b>
        </span>
        <span style={{ color: summary.tilesWithWarnings > 0 ? COLOR_WARN : COLOR_OK }}>
          Только предупреждения: <b>{summary.tilesWithWarnings}</b>
        </span>
        <span>Вершин: <b>{summary.totalVertices}</b></span>
        <span>Расчёт: <b>{Math.round(summary.elapsedMs)} мс</b></span>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14, fontSize: 12, color: 'var(--ui-text-muted)' }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
          <input type="checkbox" checked={onlyProblems} onChange={(e) => setOnlyProblems(e.target.checked)} />
          Только проблемные
        </label>
        {selectedTileId && (
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
            <input type="checkbox" checked={onlySelectedType} onChange={event => setOnlySelectedType(event.target.checked)} />
            Только {selectedTileId}
          </label>
        )}
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
          <input type="checkbox" checked={showVertices} onChange={(e) => setShowVertices(e.target.checked)} />
          Вершины
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
          <input type="checkbox" checked={showSpots} onChange={(e) => setShowSpots(e.target.checked)} />
          Споты
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          Размер
          <input
            type="range" min={110} max={320} step={10} value={cellSize}
            onChange={(e) => setCellSize(Number(e.target.value))}
          />
        </label>
        <button type="button" style={buttonStyle} onClick={() => copyText(formatAuditReport(audits))}>
          📋 Копировать отчёт
        </button>
      </div>

      {visible.length === 0 && (
        <div style={{ color: COLOR_OK, fontSize: 13, padding: 16 }}>Тайлов по выбранным фильтрам нет</div>
      )}

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: `repeat(auto-fill, minmax(${cellSize}px, 1fr))`,
          gap: 10,
        }}
      >
        {visible.map((audit) => (
          <GalleryCell
            key={auditTileKey(audit.tileId, audit.instanceIndex)}
            audit={audit}
            showVertices={showVertices}
            showSpots={showSpots}
            spotRadius={spotRadius}
            onOpen={onOpenTile}
          />
        ))}
      </div>
    </>
  );
};

// ============================================
// 🔲 ЯЧЕЙКА ГАЛЕРЕИ
// ============================================
interface GalleryCellProps {
  audit: TileAudit;
  showVertices: boolean;
  showSpots: boolean;
  spotRadius: number;
  onOpen: (tileId: string) => void;
}

const GalleryCell = memo(({ audit, showVertices, showSpots, spotRadius, onOpen }: GalleryCellProps) => {
  const color = statusColor(audit);
  const tileKey = auditTileKey(audit.tileId, audit.instanceIndex);
  const tooltip = audit.issues.length
    ? audit.issues.map((i) => `${i.severity === 'error' ? '✖' : '⚠'} ${i.message}`).join('\n')
    : 'Проблем нет';

  return (
    <button
      type="button"
      title={tooltip}
      onClick={() => onOpen(tileKey)}
      style={{
        display: 'flex', flexDirection: 'column', gap: 4, padding: 6, textAlign: 'left',
        background: 'rgba(255,255,255,0.03)', border: `1px solid ${color}`, borderRadius: 6,
        cursor: 'pointer', color: 'var(--ui-text)',
      }}
    >
      <svg viewBox="-53 -53 106 106" width="100%" style={{ display: 'block', background: '#0b1020', borderRadius: 4 }}>
        <TileGeometryLayers audit={audit} showVertices={showVertices} showSpots={showSpots} spotRadius={spotRadius} />
        <rect x={-50} y={-50} width={100} height={100} fill="none" stroke={COLOR_ERROR} strokeWidth={0.4} strokeDasharray="2 1.5" opacity={0.7} />
      </svg>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, fontSize: 11 }}>
        <span style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {tileKey}
        </span>
        <span style={{ color, flexShrink: 0 }}>
          {audit.errorCount === 0 && audit.warnCount === 0
            ? '✅'
            : `${audit.errorCount > 0 ? `✖${audit.errorCount} ` : ''}${audit.warnCount > 0 ? `⚠${audit.warnCount}` : ''}`}
        </span>
      </div>
      <div style={{ fontSize: 10.5, color: '#9ca3af' }}>
        {audit.totalVertices} вершин · seed {audit.seed}
      </div>
    </button>
  );
});
GalleryCell.displayName = 'GalleryCell';

// ============================================
// 🧵 ДОСКА ШВОВ
// ============================================
interface SeamBoardProps {
  natureParams: GeometryParams;
  flagParams: FlagParams;
  completionParams: CompletionRenderParams;
  townRoadStyle?: RenderParams['materials']['townRoads'];
  flagColor: string;
  roadPreview: Omit<RoadPreview, 'completed'>;
  roadCurbs?: GeometryParams['roadCurbs'];
  roadWidth?: number;
  tiles: readonly AuditTile[];
  audits: readonly TileAudit[];
  /** Рисовать доску в 3D вместо SVG */
  view3d: boolean;
  meshParams: MeshParams;
  wallParams?: WallParams;
  townParams?: TownParams;
  onOpenTile: (tileId: string) => void;
}

/** Сколько доск перебирается в поисках замкнутого города */
const CITY_SEARCH_LIMIT = 400;

const SeamBoard = ({
  tiles, audits, view3d, meshParams, wallParams, townParams, onOpenTile, flagParams, flagColor,
  roadPreview, roadCurbs, roadWidth, completionParams, townRoadStyle, natureParams,
}: SeamBoardProps) => {
  const [cols, setCols] = useState(6);
  const [rows, setRows] = useState(4);
  const [boardSeed, setBoardSeed] = useState('seam-board');
  const [reroll, setReroll] = useState(0);
  const [showVertices, setShowVertices] = useState(false);
  const [showBorders, setShowBorders] = useState(true);
  const [shadows, setShadows] = useState(true);
  const [wireframe, setWireframe] = useState(false);
  const [hover, setHover] = useState<Board3DHover | null>(null);
  const [showWalls, setShowWalls] = useState(true);
  const [wallGrowth, setWallGrowth] = useState(1);
  const [auditMeshes, setAuditMeshes] = useState<BoardAuditMeshes | null>(null);
  const [wallsInfo, setWallsInfo] = useState<BoardWallsInfo | null>(null);
  const [showTown, setShowTown] = useState(true);
  const [townProgress, setTownProgress] = useState(1);
  const [townInfo, setTownInfo] = useState<BoardTownInfo | null>(null);
  const [searchNote, setSearchNote] = useState('');
  const [roadPlayback, setRoadPlayback] = useState<{
    regions: readonly BoardRoad[]; replay: number; sources: ReadonlyMap<string, string>;
  }>();
  const wallInput = useRef<HTMLInputElement>(null);
  const townInput = useRef<HTMLInputElement>(null);
  const wallLabel = useRef<HTMLSpanElement>(null);
  const townLabel = useRef<HTMLSpanElement>(null);

  const board = useMemo(
    () => generateSeamBoard(tiles, cols, rows, `${boardSeed}#${reroll}`),
    [tiles, cols, rows, boardSeed, reroll]
  );

  const auditById = useMemo(() => new Map(audits.map(a => [auditTileKey(a.tileId, a.instanceIndex), a])), [audits]);

  // Меши строятся только для 3D-режима. Один бандл на тайл, дальше работает инстансинг
  const bundles = useMemo<ReadonlyMap<string, TileBundle>>(() => {
    if (!view3d) return new Map();
    return new Map(
      audits.map((audit) => [
        auditTileKey(audit.tileId, audit.instanceIndex),
        buildTileBundle(
          {
            tileId: audit.tileId,
            geometrySeed: audit.seed,
            features: audit.features,
            geometry: audit.geometry,
            spots: audit.spots,
          },
          meshParams,
          roadCurbs && roadWidth !== undefined ? { width: roadWidth, curbs: roadCurbs } : undefined,
        ),
      ])
    );
  }, [view3d, audits, meshParams, roadCurbs, roadWidth]);

  const placements = useMemo<BoardPlacement[]>(
    () =>
      (board ?? []).map((placed) => ({
        key: `${placed.col},${placed.row}`,
        tileId: auditTileKey(placed.tile.id, placed.tile.instanceIndex),
        features: placed.tile.features,
        col: placed.col,
        row: placed.row,
        rotation: placed.rotation,
      })),
    [board]
  );
  const roadRegions = useMemo(() => {
    if (!view3d || !board) return [];
    let placed = new Map<string, PlacedTile>();
    let manager = new RegionManager();
    for (const { tile, col, row, rotation } of board) {
      const template = {
        id: auditTileKey(tile.id, tile.instanceIndex),
        geometrySeed: tile.geometrySeed,
        features: [...tile.features],
      };
      const { newBoard, newRM } = applyTileToBoardAndRM(placed, manager, template, col, row, rotation);
      placed = newBoard;
      manager = newRM;
    }
    return collectRoadRegions(placed, manager, tile => bundles.get(tile.templateId), { preview: true });
  }, [board, bundles, view3d]);
  const roadAnimation = roadPlayback?.regions === roadRegions ? roadPlayback : undefined;
  // Новый набор бандлов или раскладка доски инвалидируют источники старого показа.
  if (roadPlayback && roadPlayback.regions !== roadRegions) setRoadPlayback(undefined);
  const canReplay = roadRegions.length > 0 || showWalls || showTown
    || board?.some(({ tile }) => tile.features.some(feature => feature.type === 'monastery'));

  // Скрытие слоя стен сохраняет профиль проходов и препятствий застройки.
  const effectiveWalls = useMemo(
    () => wallParams && (showWalls ? wallParams : { ...wallParams, enabled: false }),
    [showWalls, wallParams]
  );
  const wallsProp = useMemo(
    () => effectiveWalls && { params: effectiveWalls, growth: wallGrowth },
    [effectiveWalls, wallGrowth]
  );

  // Объект застройки стабилен, пока не меняются параметры и прогресс (Board3D мемоизирован)
  const townProp = useMemo(
    () => townParams && { params: townParams, progress: townProgress, visible: showTown },
    [showTown, townParams, townProgress]
  );

  /** Старт отсчитывает Canvas после подготовки мешей. Шкалы показывают тот же прогресс. */
  const playGrowth = useCallback(() => {
    const sources = pickRoadWaveSources(roadRegions, Math.random);
    setWallGrowth(1);
    setTownProgress(1);
    setRoadPlayback(previous => ({ regions: roadRegions, sources, replay: (previous?.replay ?? 0) + 1 }));
  }, [roadRegions]);

  const reportReplayProgress = useCallback((wall: number, town: number) => {
    if (wallInput.current) wallInput.current.value = String(wall);
    if (townInput.current) townInput.current.value = String(town);
    if (wallLabel.current) wallLabel.current.textContent = `${Math.round(wall * 100)}%`;
    if (townLabel.current) townLabel.current.textContent = `${Math.round(town * 100)}%`;
  }, []);
  const finishReplay = useCallback(() => setRoadPlayback(undefined), []);
  useLayoutEffect(() => {
    if (!roadAnimation) reportReplayProgress(wallGrowth, townProgress);
  }, [roadAnimation, reportReplayProgress, showWalls, showTown, wallGrowth, townProgress]);

  /**
   * Случайная доска почти никогда не замыкает город. Перебираем seed'ы, пока не найдём доску
   * с замкнутым городом (лучше — с воротами), и переключаемся на неё.
   */
  const findCityBoard = useCallback(() => {
    const refsByTile = new Map(audits.map(audit => [auditTileKey(audit.tileId, audit.instanceIndex), getCityRefs(audit)]));
    let fallback = -1;
    for (let k = 1; k <= CITY_SEARCH_LIMIT; k++) {
      const candidate = generateSeamBoard(tiles, cols, rows, `${boardSeed}#${reroll + k}`);
      if (!candidate) continue;
      const regionTiles: CityRegionTile[] = candidate.flatMap((placed) => {
        const tileKey = auditTileKey(placed.tile.id, placed.tile.instanceIndex);
        const refs = refsByTile.get(tileKey);
        if (!refs || refs.cities.length === 0) return [];
        return [{
          key: `${placed.col},${placed.row}`,
          col: placed.col,
          row: placed.row,
          rotation: placed.rotation,
          tileId: tileKey,
          cities: refs.cities,
          roadEnds: refs.roadEnds,
        }];
      });
      const closed = buildCityRegions(regionTiles).filter((region) => region.closed);
      if (closed.length === 0) continue;
      if (closed.some((region) => region.gates.length > 0)) {
        setReroll(reroll + k);
        setSearchNote(`найдена доска с воротами (попытка ${k})`);
        return;
      }
      if (fallback < 0) fallback = k;
    }
    if (fallback >= 0) {
      setReroll(reroll + fallback);
      setSearchNote('замкнутый город есть, но без ворот');
    } else {
      setSearchNote(`за ${CITY_SEARCH_LIMIT} попыток замкнутых городов нет — попробуйте другой seed или размер`);
    }
  }, [audits, tiles, cols, rows, boardSeed, reroll]);

  const meshTotals = useMemo(() => {
    let triangles = 0;
    for (const placement of placements) triangles += bundles.get(placement.tileId)?.mesh.stats.triangles ?? 0;
    return triangles;
  }, [placements, bundles]);

  const report: SeamReport | null = useMemo(
    () => board ? auditSeams(board, auditById, view3d && auditMeshes
      ? meshChecks(bundles, auditMeshes, roadCurbs?.enabled ? roadCurbs.gapRatio : undefined, wallParams?.wall.width ?? 0)
      : undefined) : null,
    [board, auditById, bundles, view3d, auditMeshes, roadCurbs, wallParams]
  );

  const worstPairs = useMemo(
    () =>
      report
        ? [...report.pairs]
            .filter(p => p.failed)
            .sort((a, b) => b.mismatchFraction - a.mismatchFraction || (b.heightGap ?? 0) - (a.heightGap ?? 0))
            .slice(0, 6)
        : [],
    [report]
  );

  const pad = 6;

  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, fontSize: 12, color: 'var(--ui-text-muted)' }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          Колонки
          <input
            type="number" min={2} max={10} value={cols} style={{ ...fieldStyle, width: 52 }}
            onChange={(e) => setCols(Math.max(2, Math.min(10, Number(e.target.value) || 2)))}
          />
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          Строки
          <input
            type="number" min={2} max={8} value={rows} style={{ ...fieldStyle, width: 52 }}
            onChange={(e) => setRows(Math.max(2, Math.min(8, Number(e.target.value) || 2)))}
          />
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          Seed доски
          <input
            type="text" value={boardSeed} style={{ ...fieldStyle, width: 120 }}
            onChange={(e) => { setBoardSeed(e.target.value); setReroll(0); }}
          />
        </label>
        <button type="button" style={buttonStyle} onClick={() => setReroll((n) => n + 1)}>🎲 Новая доска</button>
        {view3d ? (
          <>
            <button type="button" style={buttonStyle} disabled={!canReplay}
              onClick={playGrowth}>▶ Проиграть появление</button>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input type="checkbox" checked={shadows} onChange={(e) => setShadows(e.target.checked)} />
              Тени
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input type="checkbox" checked={wireframe} onChange={(e) => setWireframe(e.target.checked)} />
              Каркас
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input type="checkbox" checked={showWalls} onChange={(e) => setShowWalls(e.target.checked)} />
              🏰 Стены
            </label>
            {showWalls && (
              <>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  Рост
                  <input
                    ref={wallInput} type="range" min={0} max={1} step={0.01} value={wallGrowth} style={{ width: 110 }}
                    onChange={(e) => { setRoadPlayback(undefined); setWallGrowth(Number(e.target.value)); }}
                  />
                  <span ref={wallLabel} style={{ width: 34, fontFamily: 'monospace' }}>{Math.round(wallGrowth * 100)}%</span>
                </label>
                <button type="button" style={buttonStyle} onClick={findCityBoard}>🏰 Найти доску с городом</button>
              </>
            )}
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input type="checkbox" checked={showTown} onChange={(e) => setShowTown(e.target.checked)} />
              🏘 Застройка
            </label>
            {showTown && (
              <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                Рост застройки
                <input
                  ref={townInput} type="range" min={0} max={1} step={0.01} value={townProgress} style={{ width: 110 }}
                  onChange={(e) => { setRoadPlayback(undefined); setTownProgress(Number(e.target.value)); }}
                />
                <span ref={townLabel} style={{ width: 34, fontFamily: 'monospace' }}>{Math.round(townProgress * 100)}%</span>
              </label>
            )}
          </>
        ) : (
          <>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input type="checkbox" checked={showBorders} onChange={(e) => setShowBorders(e.target.checked)} />
              Границы тайлов
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input type="checkbox" checked={showVertices} onChange={(e) => setShowVertices(e.target.checked)} />
              Вершины
            </label>
          </>
        )}
        {report && (
          <button type="button" style={buttonStyle} onClick={() => copyText(formatAuditReport(audits, report))}>
            📋 Копировать отчёт
          </button>
        )}
      </div>

      {!board && (
        <div style={{ color: COLOR_ERROR, fontSize: 13 }}>
          ✖ Не удалось собрать доску с совпадающими портами. Попробуйте «Новая доска» или меньший размер.
        </div>
      )}

      {board && report && (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, fontSize: 12, color: 'var(--ui-text-muted)' }}>
            <button onClick={() => copyText(JSON.stringify(report, null, 2))}>Копировать стыки</button>
            <span>Стыков: <b>{report.pairs.length}</b></span>
            <span style={{ color: report.badPairs > 0 ? COLOR_ERROR : COLOR_OK }}>
              С расхождением: <b>{report.badPairs}</b>
            </span>
            <span>Высота: {!view3d ? 'только в 3D' : !auditMeshes ? 'ожидание мешей'
              : 'без данных в ' + report.pairs.reduce((n, pair) => n + pair.missingHeights, 0) + ' пробах'}</span>
            <span>Макс. доля несовпавших проб: <b>{(report.worstFraction * 100).toFixed(1)}%</b></span>
            <span>
              Несовпавших выборок:{' '}
              <b>{report.totalSamples ? ((report.mismatchedSamples / report.totalSamples) * 100).toFixed(2) : 0}%</b>
            </span>
          </div>

          {view3d ? (
            <>
              <Board3D height="clamp(280px, 95dvh - 430px, 68vh)"
                natureParams={natureParams}
                placements={placements}
                bundles={bundles}
                cols={cols}
                rows={rows}
                shadows={shadows}
                wireframe={wireframe}
                onHover={setHover}
                walls={wallsProp}
                flagParams={flagParams}
                completionParams={completionParams}
                townRoadStyle={townRoadStyle}
                flagColor={flagColor}
                roadPreview={roadPreview}
                roadRegions={roadRegions}
                roadAnimation={roadAnimation}
                onReplayProgress={reportReplayProgress}
                onReplayFinished={finishReplay}
                onAuditMeshes={setAuditMeshes}
                onWallsBuilt={setWallsInfo}
                town={townProp}
                onTownBuilt={setTownInfo}
              />
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, fontSize: 12, color: 'var(--ui-text-muted)', fontFamily: 'monospace' }}>
                <span>
                  {hover
                    ? `клетка (${hover.col}, ${hover.row})` +
                      (hover.placement
                        ? ` · ${hover.placement.tileId} · поворот ${hover.placement.rotation}°`
                        : ' · пусто') +
                      (hover.featureId ? ` · ${hover.featureId} [${hover.surface}]` : '')
                    : 'Наведите курсор на доску'}
                </span>
                <span>треугольников на сцене: {meshTotals}</span>
                <span style={{ color: showWalls && wallsInfo ? COLOR_OK : '#9ca3af' }}>
                  {!showWalls
                    ? 'стены выключены'
                    : wallsInfo
                      ? `стены: городов ${wallsInfo.cities} · башен ${wallsInfo.towers} · ворот ${wallsInfo.gates} · зубцов ${wallsInfo.merlons}`
                      : 'стен нет: на доске нет замкнутого города'}
                </span>
                <span style={{ color: showTown && townInfo ? COLOR_OK : '#9ca3af' }}>
                  {!showTown
                    ? 'застройка выключена'
                    : townInfo
                      ? `застройка: городов ${townInfo.cities} · площадей ${townInfo.squares} · участков улиц ${townInfo.streets} · домов ${townInfo.houses}`
                      : 'застройки нет: на доске нет замкнутого города'}
                </span>
                {searchNote && <span>{searchNote}</span>}
                {wallsInfo?.warnings.map((warning) => (
                  <span key={warning} style={{ color: COLOR_WARN }}>⚠ {warning}</span>
                ))}
                {townInfo?.warnings.map((warning) => (
                  <span key={warning} style={{ color: COLOR_WARN }}>⚠ {warning}</span>
                ))}
                <span>ЛКМ — панорама · ПКМ — вращение · колесо — зум</span>
              </div>
            </>
          ) : null}
          {(!view3d || report.badPairs > 0) && (
            <svg aria-label="Карта стыков"
            viewBox={`${-50 - pad} ${-50 - pad} ${cols * 100 + 2 * pad} ${rows * 100 + 2 * pad}`}
            width="100%"
            style={{ display: 'block', maxHeight: view3d ? '26vh' : '68vh', background: '#0b1020', borderRadius: 6 }}
          >
            {board.map((placed) => {
              const tileKey = auditTileKey(placed.tile.id, placed.tile.instanceIndex);
              const audit = auditById.get(tileKey);
              if (!audit) return null;
              return (
                <g
                  key={`${placed.col}-${placed.row}`}
                  transform={`translate(${placed.col * 100} ${placed.row * 100}) rotate(${placed.rotation})`}
                  style={{ cursor: 'pointer' }}
                  onClick={() => onOpenTile(tileKey)}
                >
                  <TileGeometryLayers audit={audit} showVertices={showVertices} />
                  {showBorders && (
                    <rect
                      x={-50} y={-50} width={100} height={100} fill="none"
                      stroke="#ffffff" strokeOpacity={0.25} strokeWidth={0.4} pointerEvents="none"
                    />
                  )}
                </g>
              );
            })}

            {/* Расхождения на стыках */}
            {report.pairs.flatMap((pair, pi) =>
              pair.mismatchSegments.map((seg, si) => (
                <line
                  key={`bad-${pi}-${si}`}
                  x1={seg.x1} y1={seg.y1} x2={seg.x2} y2={seg.y2}
                  stroke={COLOR_ERROR} strokeWidth={2.4} strokeLinecap="round" pointerEvents="none"
                />
              ))
            )}
            </svg>
          )}

          {worstPairs.length > 0 && (
            <div style={{ fontSize: 12, color: 'var(--ui-text-muted)' }}>
              <div style={{ fontWeight: 600, color: '#fff', marginBottom: 4 }}>Худшие стыки</div>
              {worstPairs.map((pair, i) => {
                const a = board[pair.a];
                const b = board[pair.b];
                return (
                  <div key={i} style={{ fontFamily: 'monospace', fontSize: 11.5 }}>
                    {auditTileKey(a.tile.id, a.tile.instanceIndex)} ({a.col},{a.row}) ↔ {auditTileKey(b.tile.id, b.tile.instanceIndex)} ({b.col},{b.row}):{' '}
                    {(pair.mismatchFraction * 100).toFixed(1)}% · {pair.kinds.join(', ')}
                    {' · '}дорога {pair.roadWidth.map(width => width.toFixed(2)).join(' / ')}
                    {pair.heightGap !== null && ` · Δ высоты ${pair.heightGap.toExponential(2)}`}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </>
  );
};
