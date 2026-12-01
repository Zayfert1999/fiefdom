// packages/client/src/renderer3d/tileBundles.ts
// ============================================
// 🗄 БАНДЛЫ ТАЙЛОВ ДЛЯ ИГРОВОЙ ДОСКИ
// ============================================
// Игра хранит тайлы как PlacedTile (templateId + поворот). Меш строится из
// процедурной геометрии НЕповёрнутого тайла, поворот — в матрице инстанса.
// Бандл (полигоны + меш + споты) детерминирован и кэшируется в
// geometryBundleCache, поэтому на всех клиентах тайл выглядит одинаково.
//
// Три вещи сверх кэша:
//   • getBundle       — бандл по id шаблона (с защитой от ошибок геометрии);
//   • getSolidMesh    — «сплошной» меш с боковыми стенами для одиночных
//                       тайлов (превью, анимация падения);
//   • prewarmBundles  — прогрев кэша в простое, чтобы первый тайл в руке
//                       не подвешивал кадр построением геометрии.
// ============================================
import type { TileLocation } from '@/core/geometry/monasteryGround';
import { TILE_DEFINITIONS } from '@fiefdom/shared/core/tileData';
import type { Tile } from '@fiefdom/shared/core/types';
import { getTileBundle } from '@/core/geometry/geometryBundleCache';
import { GEOMETRY_PARAMS } from '@/core/geometry/loadedGeometryParams';
import {
  buildTileMesh,
  resolveMeshParams,
  type MeshParams,
  type TileBundle,
  type TileMeshData,
} from '@/core/geometry/tileMesh';

/** Итоговые параметры меша (высоты, цвета) из geometryParams.json */
export const BOARD_MESH_PARAMS: Readonly<MeshParams> = resolveMeshParams(GEOMETRY_PARAMS.mesh);

/** Рельеф полей включён: поля рисуют общие меши регионов (fieldTerrain.ts), а не меши тайлов */
export const TERRAIN_ENABLED: boolean = BOARD_MESH_PARAMS.terrain.enabled && BOARD_MESH_PARAMS.terrain.amplitude > 0;

/**
 * Высота самой высокой точки тайла: плоские поверхности + холмы полей.
 * Рамки и метки кладутся выше этой высоты, чтобы их не закрывал рельеф.
 */
export const BOARD_TOP_Y: number =
  Math.max(...Object.values(BOARD_MESH_PARAMS.heights)) +
  BOARD_MESH_PARAMS.baseHeight +
  (TERRAIN_ENABLED ? BOARD_MESH_PARAMS.terrain.amplitude : 0);

const definitions = new Map<string, Tile>(TILE_DEFINITIONS.map((def) => [def.id, def]));
const failed = new Set<string>();

/** Описание тайла из данных (неповёрнутое) */
export const getTileDefinition = (templateId: string): Tile | undefined => definitions.get(templateId);

/** Бандл тайла; null, если шаблона нет или геометрия не построилась */
export function getBundle(templateId: string): TileBundle | null {
  const def = definitions.get(templateId);
  if (!def || failed.has(templateId)) return null;

  try {
    return getTileBundle(def, GEOMETRY_PARAMS);
  } catch (error) {
    // Один сломанный тайл не должен ронять всю доску
    failed.add(templateId);
    console.error(`❌ [tileBundles] Не удалось построить геометрию тайла ${templateId}:`, error);
    return null;
  }
}

// ============================================
// 🧊 СПЛОШНОЙ МЕШ (с боковыми стенами)
// ============================================
const solidMeshes = new WeakMap<TileBundle, TileMeshData>();

const placedMeshes = new WeakMap<TileBundle, Map<string, TileMeshData>>();

/** Монастырь и его дорога зависят от мировых координат рельефа. */
export function getPlacedMesh(bundle: TileBundle, location: TileLocation, solid = false): TileMeshData {
  if (!bundle.geometry.monastery || !bundle.fieldsOmitted) return solid ? getSolidMesh(bundle) : bundle.mesh;
  let cache = placedMeshes.get(bundle);
  if (!cache) {
    cache = new Map();
    placedMeshes.set(bundle, cache);
  }
  const rotation = ((location.rotation % 360) + 360) % 360;
  const key = `${location.col},${location.row}:${rotation}:${solid}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const mesh = buildTileMesh(bundle.geometry, bundle.features, {
    ...bundle.meshParams,
    boundaryWalls: solid || bundle.meshParams.boundaryWalls,
  }, { location: { ...location, rotation }, fields: solid ? 'flat' : 'none' });
  if (cache.size >= 256) cache.delete(cache.keys().next().value!);
  cache.set(key, mesh);
  return mesh;
}

export function placedMeshBatches<T extends TileLocation & { readonly key: string }>(
  bundle: TileBundle, placements: readonly T[],
) {
  if (!bundle.geometry.monastery || !bundle.fieldsOmitted) {
    return [{ key: bundle.tileId, mesh: bundle.mesh, placements }];
  }
  // Высота дороги у монастыря зависит от клетки доски. Остальные тайлы используют общий меш по шаблону.
  return placements.map(placement => ({ key: placement.key, mesh: getPlacedMesh(bundle, placement), placements: [placement] }));
}

/**
 * Меш тайла с боковыми стенами и подложкой: выглядит цельным блоком
 * при взгляде сбоку. Нужен одиночным тайлам (превью, падение) — на доске
 * стены на стыках скрыты соседями и не строятся.
 */
function getSolidMesh(bundle: TileBundle): TileMeshData {
  const cached = solidMeshes.get(bundle);
  if (cached) return cached;

  const mesh = buildTileMesh(bundle.geometry, bundle.features, {
    ...GEOMETRY_PARAMS.mesh,
    boundaryWalls: true,
  });
  solidMeshes.set(bundle, mesh);
  return mesh;
}

// ============================================
// 🔥 ПРОГРЕВ
// ============================================
type IdleHandle = number;

const requestIdle = (callback: () => void): IdleHandle => {
  if (typeof window.requestIdleCallback === 'function') {
    return window.requestIdleCallback(callback, { timeout: 500 });
  }
  return window.setTimeout(callback, 16);
};

const cancelIdle = (handle: IdleHandle): void => {
  if (typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(handle);
  else window.clearTimeout(handle);
};

/**
 * Строит бандлы всех тайлов набора по одному за «простой» браузера.
 * Возвращает функцию отмены.
 */
export function prewarmBundles(templateIds?: readonly string[]): () => void {
  const queue = [...(templateIds ?? TILE_DEFINITIONS.map((def) => def.id))];
  let handle: IdleHandle | null = null;
  let cancelled = false;

  const step = (): void => {
    handle = null;
    if (cancelled) return;
    const next = queue.shift();
    if (next === undefined) return;
    getBundle(next);
    if (queue.length > 0) handle = requestIdle(step);
  };

  handle = requestIdle(step);
  return () => {
    cancelled = true;
    if (handle !== null) cancelIdle(handle);
  };
}