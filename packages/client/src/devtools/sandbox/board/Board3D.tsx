/** Сцена песочницы собирает доску из игровых мешей, материалов, пропсов и щитов. */
// 🧱 3D-ДОСКА: СКЕЛЕТ
// Показывает набор расставленных тайлов (PlacedTile → TilePlacement) в 3D:
//   • природные пропсы используют те же контуры, рельеф и инстансинг, что и в игре;
//   • один InstancedMesh на каждый тип тайла (меш и вершинные цвета общие)
//   • поля с рельефом — ОБЩИЕ меши регионов (fieldRegions.ts): поля соседних тайлов сшиты
//     в один меш без швов, высота — мировой шум. Включаются сами, когда бандлы построены без полей
//     (TileBundle.fieldsOmitted, т.е. mesh.terrain.enabled); иначе поля плоские, в мешах тайлов
//   • MapControls: ЛКМ — панорама по земле, ПКМ — вращение, колесо — зум
//   • пикинг клетки лучом до плоскости доски (без рейкаста по мешам),
//     пикинг фичи под курсором — по индексу треугольника → группа меша
//   • подсветка клетки под курсором (в том числе пустой — для будущей
//     постановки тайлов)
//
// 🏰 Городские стены (walls): для каждого ЗАМКНУТОГО города строится один меш стен с башнями,
//    воротами и зубцами. Флаги используют тот же прогресс роста walls.growth и тот же рендер, что в игре.
//
// 🏘 Застройка (town): внутри каждого ЗАМКНУТОГО города — главная площадь, улицы и домики
//    (geometry/city/town/cityTown.ts). Рост домов управляется town.progress.
//
// Кладка и золотистая подсветка используют игровой фронт и общий бюджет завершения.
import type { TileFeature } from '@fiefdom/shared/game/types';
import { TileShields } from '@/renderer3d/props/shield/ShieldsLayer3D';
import { TileTransform } from '@/renderer3d/tiles/TileTransform';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { BoardCanvas } from '@/renderer3d/board/BoardCanvas';
import { PAINTERLY_PALETTE } from '@/theme/renderPalette';
import { Line, MapControls } from '@react-three/drei';
import type { MeshGroup, MeshSurface, TileBundle } from '@/geometry/tile/tileMesh';
import {
  FieldRegionMeshCache,
  buildFieldRegionMeshes,
  locateFieldFeature,
  type FieldRegionTile,
} from '@/geometry/terrain/fieldRegions';
import { CityWallCache, buildCityWallModels } from '@/geometry/city/walls/cityWalls';
import { CityTownCache, buildCityTownModels } from '@/geometry/city/town/cityTown';
import { geometryTileId } from '@/geometry/cache/bundleToken';
import { buildCityRegions, getCityRefs, type CityRegionTile } from '@/geometry/city/cityRegions';
import { wallGrowthAt, type WallParams } from '@/geometry/city/walls/wallParams';
import { townProgressAt, type TownParams } from '@/geometry/city/town/townParams';
import { CityWallMeshObject } from '@/renderer3d/cities/walls/CityWallMeshObject';
import { CityFlags, CityFlagScene } from '@/renderer3d/cities/walls/CityFlags';
import { RENDER_PARAMS, type CompletionRenderParams, type FlagParams, type RenderParams } from '@/renderer3d/config/renderParams';
import { ANIMATION_TIMING } from '@fiefdom/shared/game/animationTiming';
import { BoardCompletionOverlay } from '@/renderer3d/overlays/CompletionOverlay3D';
import {
  cityPulseTiming, createCompletionClock, monasteryCompletionArea, townCompletionTiming, type CompletionClock,
} from '@/renderer3d/overlays/completionTiming';
import type { CitySurfacePulse } from '@/renderer3d/overlays/CompletionSurface';
import { CityTownMeshObject } from '@/renderer3d/cities/town/CityTownMeshObject';
import { tileTerrainFlattenAreas } from '@/geometry/terrain/terrainFlatten';
import { RegionMeshObject, TILE_SIZE, TileInstances, type RegionHit, type TilePlacement } from '@/renderer3d/tiles/TileMeshObjects';
import { NatureProps } from '@/renderer3d/tiles/NatureProps';
import type { GeometryParams } from '@/geometry/config/geometryParams';
import { RoadRegion3D, useRoadBollard } from '@/renderer3d/roads/CompletedRoadsLayer3D';
import type { BoardRoad } from '@/renderer3d/roads/boardRoads';
import { getWave, roadCompletionStates, roadSurfaceStates } from '@/renderer3d/roads/roadPlayback';
import type { RoadPreview } from '../params/controls/RoadControls';
import { ContactShadowSamples } from '../view/ContactShadowSamples';
import { useShadowCaster } from '@/renderer3d/lighting/shadowInvalidation';

/** Тайл на доске: ссылка на бандл + позиция */
export interface BoardPlacement extends TilePlacement {
  /** id бандла (TileBundle.tileId) */
  readonly tileId: string;
  readonly features: readonly TileFeature[];
}

/** Что сейчас под курсором */
export interface Board3DHover {
  readonly col: number;
  readonly row: number;
  /** null — пустая клетка */
  readonly placement: BoardPlacement | null;
  readonly featureId?: string;
  readonly surface?: MeshSurface;
  /** Регион полей под курсором (только для общих мешей регионов) */
  readonly regionId?: string;
}

/** Сводка по стенам для панели песочницы */
export interface BoardWallsInfo {
  readonly cities: number;
  readonly towers: number;
  readonly gates: number;
  readonly merlons: number;
  readonly warnings: readonly string[];
}

/** Сводка по застройке для панели песочницы */
export interface BoardTownInfo {
  readonly cities: number;
  readonly squares: number;
  readonly streets: number;
  readonly houses: number;
  readonly warnings: readonly string[];
}

export interface BoardAuditMeshes {
  fields: readonly import('@/geometry/terrain/fieldRegions').FieldRegionMesh[];
  walls: readonly import('@/geometry/city/walls/cityWalls').CityWallModel[];
}

interface Board3DProps {
  onAuditMeshes?: (value: BoardAuditMeshes | null) => void;
  natureParams: GeometryParams;
  flagParams: FlagParams;
  completionParams: CompletionRenderParams;
  townRoadStyle?: RenderParams['materials']['townRoads'];
  flagColor: string;
  roadPreview: Omit<RoadPreview, 'completed'>;
  roadRegions: readonly BoardRoad[];
  roadAnimation?: { readonly sources: ReadonlyMap<string, string>; readonly replay: number };
  onReplayProgress?: (wall: number, town: number) => void;
  onReplayFinished?: () => void;
  placements: readonly BoardPlacement[];
  bundles: ReadonlyMap<string, TileBundle>;
  cols: number;
  rows: number;
  shadows?: boolean;
  wireframe?: boolean;
  /** Высота подсветки клетки над доской */
  highlightHeight?: number;
  height?: number | string;
  onHover?: (hover: Board3DHover | null) => void;
  /** Городские стены: параметры и степень роста (0 — под землёй, 1 — полная высота). Без параметров стен нет */
  walls?: { readonly params: WallParams; readonly growth?: number };
  /** Сводка по построенным стенам (null — стен нет) */
  onWallsBuilt?: (info: BoardWallsInfo | null) => void;
  /** Застройка городов: параметры и линейный прогресс роста (0 — нет, 1 — готово). Без параметров застройки нет */
  town?: { readonly params: TownParams; readonly progress?: number; readonly visible?: boolean };
  /** Сводка по построенной застройке (null — застройки нет) */
  onTownBuilt?: (info: BoardTownInfo | null) => void;
}

function CompletionReplayFrame({ replay, end, report, onFinished }: {
  replay: CompletionClock; end: number; report: () => void; onFinished?: () => void;
}) {
  useFrame(({ clock }, delta) => {
    const previous = replay.readElapsed();
    const elapsed = replay.elapsedAt(clock.elapsedTime, delta);
    if (elapsed !== previous || elapsed === 0) report();
    if (previous < end && elapsed === end) onFinished?.();
  }, -1);
  return null;
}

function ShadowBoardOffset({ x, z }: { x: number; z: number }) {
  useShadowCaster(x, z);
  return null;
}

// 🔲 ПОДСВЕТКА КЛЕТКИ
const CellHighlight = memo(({ col, row, y }: { col: number; row: number; y: number }) => {
  const half = TILE_SIZE / 2;
  const points = useMemo<[number, number, number][]>(
    () => [
      [-half, 0, -half],
      [half, 0, -half],
      [half, 0, half],
      [-half, 0, half],
      [-half, 0, -half],
    ],
    [half]
  );

  return (
    <group position={[col * TILE_SIZE, y, row * TILE_SIZE]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[TILE_SIZE, TILE_SIZE]} />
        <meshBasicMaterial color="#38bdf8" transparent opacity={0.16} depthWrite={false} />
      </mesh>
      <Line points={points} color="#38bdf8" lineWidth={2} />
    </group>
  );
});
CellHighlight.displayName = 'CellHighlight';

// 🌍 СЦЕНА
export const Board3D = memo(({
  natureParams,
  flagParams,
  completionParams,
  townRoadStyle = RENDER_PARAMS.materials.townRoads,
  flagColor,
  roadPreview,
  roadRegions,
  roadAnimation,
  onReplayProgress,
  onReplayFinished,
  placements,
  bundles,
  cols,
  rows,
  shadows = true,
  wireframe = false,
  highlightHeight = 12,
  height = '68vh',
  onHover,
  walls,
  onWallsBuilt,
  onAuditMeshes,
  town,
  onTownBuilt,
}: Board3DProps) => {
  const [hoverCell, setHoverCell] = useState<{ col: number; row: number } | null>(null);
  const lastKey = useRef<string>('');
  const regionCache = useRef(new FieldRegionMeshCache());
  const wallCache = useRef(new CityWallCache());
  const townCache = useRef(new CityTownCache());
  const roadModel = useRoadBollard(roadRegions.length > 0 && natureParams.roadCurbs.enabled && roadPreview.bollards.enabled && roadPreview.colors.length > 0);
  const roadRender = roadPreview.render;
  const roadPlaybacks = useMemo(() => roadRegions.map(({ rootKey, segments }) => {
    const source = roadAnimation?.sources.get(rootKey);
    const wave = roadAnimation && source
      ? getWave(segments, { source, replay: roadAnimation.replay }, roadRender, completionParams) : undefined;
    return { rootKey, segments, wave };
  }), [roadRegions, roadAnimation, roadRender, completionParams]);
  const roadStates = useMemo(() => roadSurfaceStates(roadPlaybacks, roadRender.wave), [roadPlaybacks, roadRender.wave]);
  const roadPulses = useMemo(() => {
    const active = roadPlaybacks.find(({ wave }) => wave);
    return roadCompletionStates(active ? [active] : []);
  }, [roadPlaybacks]);

  const townParams = town?.params;
  const townAnimation = completionParams.city.town;
  const townTiming = useMemo(() => townCompletionTiming(townAnimation), [townAnimation]);
  const replayEnd = ANIMATION_TIMING.regionMs;
  const replay = useMemo(() => roadAnimation && createCompletionClock(undefined, replayEnd), [roadAnimation, replayEnd]);
  const placementsByKey = useMemo(() => new Map(placements.map(placement => [placement.key, placement])), [placements]);
  const tileAt = useCallback((key: string) => {
    const placement = placementsByKey.get(key);
    const bundle = placement && bundles.get(placement.tileId);
    if (placement && bundle) return { ...placement, bundle };
  }, [placementsByKey, bundles]);
  const monasteryPulses = useMemo(() => {
    if (!replay) return [];
    let best: ReturnType<typeof monasteryCompletionArea> = [];
    for (const { key, col, row } of placements) {
      if (!tileAt(key)?.bundle.features.some(feature => feature.type === 'monastery')) continue;
      const area = monasteryCompletionArea(placementsByKey, col, row);
      if (area.length > best.length) best = area;
      if (best.length === 9) break;
    }
    return best.length ? [{ area: best, clock: replay }] : [];
  }, [replay, placements, placementsByKey, tileAt]);

  // Центр доски: сдвигаем всю сцену, чтобы он оказался в мировом (0, 0, 0)
  const centerX = ((cols - 1) * TILE_SIZE) / 2;
  const centerZ = ((rows - 1) * TILE_SIZE) / 2;
  const extent = Math.max(cols, rows) * TILE_SIZE;

  // Размножаем один меш на все клетки с этим тайлом
  const groups = useMemo(() => {
    const byTile = new Map<string, BoardPlacement[]>();
    for (const placement of placements) {
      const list = byTile.get(placement.tileId);
      if (list) list.push(placement);
      else byTile.set(placement.tileId, [placement]);
    }
    return [...byTile.entries()];
  }, [placements]);

  // Поля региональными мешами: только если ВСЕ бандлы построены без полей (иначе поля задвоились бы)
  const regionTiles = useMemo<FieldRegionTile[] | null>(() => {
    if (placements.length === 0) return null;
    const tiles: FieldRegionTile[] = [];
    for (const placement of placements) {
      const bundle = bundles.get(placement.tileId);
      if (!bundle || !bundle.fieldsOmitted) return null;
      tiles.push({
        key: placement.key,
        col: placement.col,
        row: placement.row,
        rotation: placement.rotation,
        // Токен геометрии в id тайла: после смены шума и т. п. бандл новый, и кэш регионов не отдаст старый меш
        tileId: geometryTileId(placement.tileId, bundle),
        fields: bundle.fieldPolygons,
        flattenAreas: tileTerrainFlattenAreas(bundle.geometry, bundle.meshParams, placement.col, placement.row, placement.rotation),
      });
    }
    return tiles;
  }, [placements, bundles]);

  const regions = useMemo(() => {
    if (!regionTiles) return [];
    const first = bundles.get(placements[0].tileId);
    return first ? buildFieldRegionMeshes(regionTiles, first.meshParams, regionCache.current) : [];
  }, [regionTiles, bundles, placements]);
  const natureTerrain = useMemo(() => ({ tiles: regionTiles, regions }), [regionTiles, regions]);
  const natureTiles = useMemo(() => placements.flatMap(placement => {
    const bundle = bundles.get(placement.tileId);
    return bundle ? [{ ...placement, bundle, seed: `${bundle.geometrySeed}:${placement.tileId}` }] : [];
  }), [bundles, placements]);

  // Тайлы с городами: общий вход для стен и застройки
  const cityRegions = useMemo(() => {
    const tiles: CityRegionTile[] = [];
    for (const placement of placements) {
      const bundle = bundles.get(placement.tileId);
      if (!bundle) continue;
      const refs = getCityRefs(bundle);
      if (refs.cities.length === 0) continue;
      tiles.push({
        key: placement.key,
        col: placement.col,
        row: placement.row,
        rotation: placement.rotation,
        tileId: geometryTileId(placement.tileId, bundle),
        geometrySeed: bundle.geometrySeed,
        cities: refs.cities,
        roadEnds: refs.roadEnds,
      });
    }
    return buildCityRegions(tiles).filter(region => region.closed);
  }, [placements, bundles]);

  // Стены замкнутых городов: меши кэшируются по составу города и параметрам стен
  const wallParams = walls?.params;
  const flagColors = useMemo(() => [flagColor], [flagColor]);
  const wallModels = useMemo(() => {
    if (!wallParams) return [];
    return buildCityWallModels(cityRegions, wallParams, wallCache.current);
  }, [cityRegions, wallParams]);

  // Диагностика читает готовые мировые меши только при смене геометрии.
  useEffect(() => {
    onAuditMeshes?.({ fields: regions, walls: wallModels });
    return () => onAuditMeshes?.(null);
  }, [regions, wallModels, onAuditMeshes]);

  // Застройка замкнутых городов: площадь, улицы, дома (так же кэшируется)
  const townModels = useMemo(() => {
    if (!townParams) return [];
    return buildCityTownModels(cityRegions, townParams.enabled ? townParams : { ...townParams, enabled: true }, townAnimation.buckets,
      natureParams.walls, natureParams.decor, townCache.current);
  }, [cityRegions, townParams, townAnimation.buckets, natureParams.walls, natureParams.decor]);

  const cityPulses = useMemo(() => {
    const cities = new Map<string, CitySurfacePulse>();
    const city = townModels.find(model => model.wave);
    if (replay && city?.wave && townParams) {
      const { center, distance } = city.wave;
      const wave = { center, ...cityPulseTiming(completionParams.city.town, completionParams, distance), clock: replay };
      for (const key of city.featureKeys) cities.set(key, wave);
    }
    return cities;
  }, [replay, townModels, townParams, completionParams]);

  const growth = () => wallGrowthAt(replay?.readElapsed() ?? 0, ANIMATION_TIMING.regionMs * completionParams.city.walls.riseFraction);
  const readTownProgress = () => {
    return townProgressAt((replay?.readElapsed() ?? 0) - townTiming.delay, townTiming.rise);
  };
  const reportProgress = () => onReplayProgress?.(growth(), readTownProgress());

  // Поверхность города берём у первого бандла (параметры меша у всех одинаковые)
  const wallBaseY = useMemo(() => {
    const mesh = bundles.get(placements[0]?.tileId ?? '')?.meshParams;
    return mesh ? mesh.baseHeight + mesh.heights.city : 0;
  }, [bundles, placements]);

  useEffect(() => {
    if (!onWallsBuilt) return;
    if (wallModels.length === 0) {
      onWallsBuilt(null);
      return;
    }
    onWallsBuilt({
      cities: wallModels.length,
      towers: wallModels.reduce((n, m) => n + m.stats.towers, 0),
      gates: wallModels.reduce((n, m) => n + m.stats.gates, 0),
      merlons: wallModels.reduce((n, m) => n + m.stats.merlons, 0),
      warnings: wallModels.flatMap((m) => m.warnings),
    });
  }, [wallModels, onWallsBuilt]);

  useEffect(() => {
    if (!onTownBuilt) return;
    if (townModels.length === 0) {
      onTownBuilt(null);
      return;
    }
    onTownBuilt({
      cities: townModels.length,
      squares: townModels.reduce((n, m) => n + m.stats.squares, 0),
      streets: townModels.reduce((n, m) => n + m.stats.streets, 0),
      houses: townModels.reduce((n, m) => n + m.stats.houses, 0),
      warnings: townModels.flatMap((m) => m.warnings),
    });
  }, [townModels, onTownBuilt]);

  /** Сообщаем наружу только об изменениях, а не о каждом движении мыши */
  const emit = useCallback(
    (next: Board3DHover | null) => {
      const key = next
        ? `${next.col},${next.row},${next.featureId ?? ''},${next.regionId ?? ''},${next.placement?.rotation ?? ''}`
        : '';
      if (key === lastKey.current) return;
      lastKey.current = key;
      setHoverCell(next ? { col: next.col, row: next.row } : null);
      onHover?.(next);
    },
    [onHover]
  );

  const handleInstanceHover = useCallback(
    (hit: { placement: TilePlacement; group: MeshGroup | null } | null) => {
      if (!hit) {
        emit(null);
        return;
      }
      const placement = hit.placement as BoardPlacement;
      emit({
        col: placement.col,
        row: placement.row,
        placement,
        featureId: hit.group?.featureId,
        surface: hit.group?.surface,
      });
    },
    [emit]
  );

  const handleRegionHover = useCallback(
    (hit: RegionHit | null) => {
      if (!hit || !regionTiles) {
        emit(null);
        return;
      }
      // Координаты сцены → координаты доски (сцена сдвинута на центр)
      const x = hit.x + centerX;
      const z = hit.z + centerZ;
      const located = locateFieldFeature(hit.region, regionTiles, x, z);
      const col = located?.col ?? Math.round(x / TILE_SIZE);
      const row = located?.row ?? Math.round(z / TILE_SIZE);
      const placement = placements.find((p) => p.col === col && p.row === row) ?? null;
      emit({ col, row, placement, featureId: located?.featureId, surface: 'field', regionId: hit.region.id });
    },
    [centerX, centerZ, regionTiles, placements, emit]
  );

  const handleGroundMove = useCallback(
    (event: ThreeEvent<PointerEvent>) => {
      // Точка в мировых координатах → клетка доски
      const col = Math.round((event.point.x + centerX) / TILE_SIZE);
      const row = Math.round((event.point.z + centerZ) / TILE_SIZE);
      const placement = placements.find((p) => p.col === col && p.row === row) ?? null;
      emit({ col, row, placement });
    },
    [centerX, centerZ, placements, emit]
  );

  const width = cols * TILE_SIZE;
  const depth = rows * TILE_SIZE;
  const sample = placements.find(placement => placement.features.some(feature => feature.type === 'road')) ?? placements[0];
  const sampleBundle = sample && bundles.get(sample.tileId);

  return (
    <div style={{ width: '100%', height, borderRadius: 8, overflow: 'hidden' }}>
      <BoardCanvas
        shadows={shadows}
        shadowBounds={{ width, depth }}
        camera={{ position: [0, extent * 1.05 + 100, extent * 0.8 + 80], fov: 40, near: 1, far: 10000 }}
      >
        {replay && <CompletionReplayFrame replay={replay} end={replayEnd} report={reportProgress} onFinished={onReplayFinished} />}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.05, 0]} receiveShadow>
          <planeGeometry args={[extent * 8, extent * 8]} />
          <meshStandardMaterial color={PAINTERLY_PALETTE.boardFloor} roughness={1} />
        </mesh>

        <group position={[-centerX, 0, -centerZ]}>
          <ShadowBoardOffset x={centerX} z={centerZ} />
          {sampleBundle && <ContactShadowSamples bundle={sampleBundle} terrain={natureTerrain}
            tile={sample} features={sample.features} />}
          {placements.map(({ key, tileId, col, row, rotation, features }) => {
            const bundle = bundles.get(tileId);
            if (!bundle || !features.some(feature => feature.type === 'city' && feature.shieldSpot)) return null;
            return (
              <TileTransform key={key} x={col} y={row} rotation={rotation}>
                <TileShields features={features} meshParams={bundle.meshParams} />
              </TileTransform>
            );
          })}
          <NatureProps tiles={natureTiles} params={natureParams} terrain={natureTerrain} wireframe={wireframe} />
          {groups.map(([tileId, list]) => {
            const bundle = bundles.get(tileId);
            if (!bundle) return null;
            return <TileInstances key={tileId} mesh={bundle.mesh} placements={list} wireframe={wireframe} onHover={handleInstanceHover}
              roadSegments={bundle.roadCurbs} roadStates={roadStates} />;
          })}

          {/* Поля: общий меш на регион (мировые координаты доски) */}
          {roadPlaybacks.map(({ rootKey, segments, wave }) =>
            <RoadRegion3D key={rootKey} segments={segments} colors={roadPreview.colors} bollards={roadPreview.bollards}
              model={roadModel} wireframe={wireframe}
              wave={roadRender.wave ? wave : undefined} />)}
          {regions.map((region) => (
            <RegionMeshObject
              key={region.signature}
              region={region}
              wireframe={wireframe}
              onHover={handleRegionHover}
            />
          ))}

          {/* Стены замкнутых городов (мировые координаты доски, в рейкасте не участвуют) */}
          {wallModels.map((model) => (
            <CityWallMeshObject
              key={model.signature}
              model={model}
              baseY={wallBaseY}
              growth={replay ? growth : walls?.growth ?? 1}
              wireframe={wireframe}
            />
          ))}
          {wallModels.length > 0 && (
            <CityFlagScene params={flagParams}>
              {wallModels.map(model => (
                <CityFlags key={model.signature} towers={model.towers} colors={flagColors}
                  baseY={wallBaseY} growth={replay ? growth : walls?.growth ?? 1} />
              ))}
            </CityFlagScene>
          )}

          {/* Застройка замкнутых городов (мировые координаты доски, в рейкасте не участвуют) */}
          {town?.visible !== false && townParams?.enabled && townModels.map((model) => (
            <CityTownMeshObject
              key={model.signature}
              model={model}
              roadStyle={townRoadStyle}
              baseY={wallBaseY}
              progress={replay ? readTownProgress : town?.progress ?? 1}
              stagger={townTiming?.stagger ?? 0}
              wireframe={wireframe}
            />
          ))}

          {replay && <BoardCompletionOverlay tileAt={tileAt} fields={regions} roads={roadPulses}
            cities={cityPulses} neighborhoods={monasteryPulses} params={completionParams} />}

          {/* Невидимая плоскость для пикинга клеток, в том числе пустых */}
          <mesh
            rotation={[-Math.PI / 2, 0, 0]}
            position={[centerX, 0.01, centerZ]}
            onPointerMove={handleGroundMove}
            onPointerOut={() => emit(null)}
          >
            <planeGeometry args={[(cols + 4) * TILE_SIZE, (rows + 4) * TILE_SIZE]} />
            <meshBasicMaterial transparent opacity={0} depthWrite={false} />
          </mesh>

          {hoverCell && <CellHighlight col={hoverCell.col} row={hoverCell.row} y={highlightHeight} />}
        </group>

        <MapControls
          makeDefault
          enableDamping
          dampingFactor={0.08}
          screenSpacePanning={false}
          minDistance={60}
          maxDistance={extent * 3}
          maxPolarAngle={Math.PI / 2.15}
        />
      </BoardCanvas>
    </div>
  );
});
Board3D.displayName = 'Board3D';
