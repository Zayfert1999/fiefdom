/** Собирает поверхности активных волн завершения в игре и на доске песочницы. */
import { memo, useMemo } from 'react';
import type { TileBundle } from '@/geometry/tile/tileMesh';
import type { FieldRegionMesh } from '@/geometry/terrain/fieldRegions';
import { worldToTile } from '@/geometry/regions/regionStitch';
import { getBundle } from '@/assets/tileGeometry';
import type { CompletionAnimation } from '@/state/types';
import { useGameStore } from '@/state/useGameStore';
import { cellKey, parseFeatureKey } from '../board/boardMath';
import { RENDER_PARAMS, type CompletionRenderParams } from '../config/renderParams';
import { getRoadVertexData } from '../materials/roadSurface';
import type { RoadCompletionStates } from '../roads/roadPlayback';
import { TileTransform } from '../tiles/TileTransform';
import { useFieldTerrain } from '../terrain/useFieldTerrain';
import { useCityTown } from '../cities/town/useCityTown';
import {
  cityPulseTiming, createCompletionClock, monasteryCompletionArea, monasteryPulseTiming, type CompletionClock,
} from './completionTiming';
import {
  CompletionSurface, MAX_FIELD_CELLS, type CitySurfacePulse, type FieldCellPulse, type TilePulse,
} from './CompletionSurface';

type Area = ReturnType<typeof monasteryCompletionArea>;
interface NeighborhoodPulse {
  area: Area;
  clock: CompletionClock;
}

interface TileSurface {
  col: number;
  row: number;
  rotation: number;
  bundle: TileBundle;
}

interface BoardCompletionOverlayProps {
  tileAt: (key: string) => TileSurface | undefined;
  fields: readonly FieldRegionMesh[];
  roads: RoadCompletionStates;
  cities: ReadonlyMap<string, CitySurfacePulse>;
  neighborhoods: readonly NeighborhoodPulse[];
  params: CompletionRenderParams;
}

const fieldIndex = new WeakMap<readonly FieldRegionMesh[], Map<string, Set<FieldRegionMesh>>>();

function fieldsByCell(fields: readonly FieldRegionMesh[]) {
  let index = fieldIndex.get(fields);
  if (index) return index;
  index = new Map();
  for (const field of fields) {
    for (const featureKey of field.featureKeys) {
      const key = featureKey.slice(0, featureKey.indexOf(':'));
      const regions = index.get(key) ?? new Set();
      regions.add(field);
      index.set(key, regions);
    }
  }
  fieldIndex.set(fields, index);
  return index;
}

function prepareSurfaces({ tileAt, fields, roads, cities, neighborhoods, params }: BoardCompletionOverlayProps) {
  const cells = new Map<string, { x: number; y: number; pulses: TilePulse[] }>();
  const { delayPerTile, duration } = monasteryPulseTiming(params.monastery);
  for (const { area, clock } of neighborhoods) {
    for (const { key, x, y, distance } of area) {
      const cell = cells.get(key) ?? { x, y, pulses: [] };
      cell.pulses.push({ clock, delay: distance * delayPerTile, duration });
      cells.set(key, cell);
    }
  }

  const features = new Map<string, Set<string>>();
  function addFeature(key: string, id: string) {
    const ids = features.get(key) ?? new Set();
    ids.add(id);
    features.set(key, ids);
  }

  for (const key of cells.keys()) {
    const tile = tileAt(key);
    for (const group of tile?.bundle.mesh.groups ?? []) {
      if (group.surface !== 'base') addFeature(key, group.featureId);
    }
  }

  for (const key of [...roads.keys(), ...cities.keys()]) {
    const parts = parseFeatureKey(key);
    if (parts) addFeature(cellKey(parts.x, parts.y), parts.featureId);
  }

  const fieldMasks = new Map<FieldRegionMesh, FieldCellPulse[]>();
  if (cells.size) {
    const index = fieldsByCell(fields);
    for (const [key, cell] of cells) {
      for (const field of index.get(key) ?? []) {
        const mask = fieldMasks.get(field) ?? [];
        mask.push(cell);
        fieldMasks.set(field, mask);
      }
    }
  }

  return {
    tiles: [...features].flatMap(([key, ids]) => {
      const tile = tileAt(key);
      if (!tile) return [];
      const { bundle, col, row, rotation } = tile;
      const pulses = cells.get(key)?.pulses;
      const surfaces = [...ids].flatMap(featureId => {
        const featureKey = `${key}:${featureId}`;
        const state = roads.get(featureKey);
        const roadData = state && getRoadVertexData(bundle.mesh, bundle.roadCurbs);
        const road = state && roadData?.slots.includes(featureId)
          ? { state, coordinates: roadData.coordinates } : undefined;
        const city = cities.get(featureKey);
        if (!pulses && !road && !city) return [];
        return [{
          featureId, road, pulses,
          city: city && { ...city, center: worldToTile(col, row, rotation, ...city.center) },
        }];
      });
      return [{ tile, key, surfaces }];
    }),
    fields: [...fieldMasks].flatMap(([field, mask]) => Array.from(
      { length: Math.ceil(mask.length / MAX_FIELD_CELLS) },
      (_, i) => ({ field, key: `${field.signature}:${i}`, cells: mask.slice(i * MAX_FIELD_CELLS, (i + 1) * MAX_FIELD_CELLS) }),
    )),
  };
}

export const BoardCompletionOverlay = memo((props: BoardCompletionOverlayProps) => {
  const { tileAt, fields, roads, cities, neighborhoods, params } = props;
  const surfaces = useMemo(() => prepareSurfaces({ tileAt, fields, roads, cities, neighborhoods, params }),
    [tileAt, fields, roads, cities, neighborhoods, params]);
  return <>
    {surfaces.tiles.map(({ tile, key, surfaces }) => (
      <TileTransform key={key} x={tile.col} y={tile.row} rotation={tile.rotation}>
        {surfaces.map(surface => (
          <CompletionSurface key={surface.featureId} mesh={tile.bundle.mesh} params={params} {...surface} />
        ))}
      </TileTransform>
    ))}
    {surfaces.fields.map(({ key, field, cells }) => (
      <CompletionSurface key={key} mesh={field.mesh} featureId={field.id} params={params} cells={cells} />
    ))}
  </>;
});
BoardCompletionOverlay.displayName = 'BoardCompletionOverlay';

const confirmedAreas = new WeakMap<CompletionAnimation, Area>();

export const CompletionOverlay3D = memo(({ roads }: { roads: RoadCompletionStates }) => {
  const active = useGameStore(s => s.completionAnimations);
  const board = useGameStore(s => s.board);
  const towns = useCityTown();
  const terrain = useFieldTerrain();
  const params = RENDER_PARAMS.effects.completion;

  const detail = useMemo(() => {
    const cities = new Map<string, CitySurfacePulse>();
    const neighborhoods: NeighborhoodPulse[] = [];
    for (const event of active) {
      const { region, startTime } = event;
      // Последний тайл может одновременно окружить отзываемого аббата. Тип события
      // сохраняет короткий показ отзыва и в этом случае.
      if (!region.isComplete || region.reason === 'recall') continue;
      if (region.type === 'city') {
        const model = towns.find(town => town.rootKey === region.rootKey)?.model;
        if (!model?.wave) continue;
        const { center, distance } = model.wave;
        const wave = { center, ...cityPulseTiming(params.city.town, params, distance), clock: createCompletionClock(startTime) };
        for (const key of model.featureKeys) cities.set(key, wave);
      } else if (region.type === 'monastery' || region.type === 'garden') {
        let area = confirmedAreas.get(event);
        if (!area) {
          const center = parseFeatureKey(region.rootKey);
          if (!center) continue;
          area = monasteryCompletionArea(board, center.x, center.y);
          confirmedAreas.set(event, area);
        }
        // Финальный подсчёт оценивает и незамкнутые монастыри и сады.
        // В игре золотая волна соответствует физическому завершению.
        if (area.length === 9) neighborhoods.push({ area, clock: createCompletionClock(startTime) });
      }
    }
    return { cities, neighborhoods };
  }, [active, board, params, towns]);

  const tileAt = useMemo(() => (key: string) => {
    const tile = board.get(key);
    const bundle = tile && getBundle(tile.templateId, tile.geometrySeed);
    if (tile && bundle) return { bundle, col: tile.x, row: tile.y, rotation: tile.rotation };
  }, [board]);

  if (!roads.size && !detail.cities.size && !detail.neighborhoods.length) return null;
  return <BoardCompletionOverlay tileAt={tileAt} fields={terrain.regions} roads={roads} params={params} {...detail} />;
});
CompletionOverlay3D.displayName = 'CompletionOverlay3D';
