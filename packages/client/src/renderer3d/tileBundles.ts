// packages/client/src/renderer3d/tileBundles.ts
// ============================================
// 🗄 БАНДЛЫ ТАЙЛОВ ДЛЯ ИГРОВОЙ ДОСКИ
// ============================================
// Игра хранит зерно экземпляра в PlacedTile. Меш строится из
// процедурной геометрии НЕповёрнутого тайла, поворот — в матрице инстанса.
// Бандл (полигоны + меш + споты) детерминирован и кэшируется в
// geometryBundleCache, поэтому на всех клиентах тайл выглядит одинаково.
//
//   • getBundle       — бандл по id шаблона и зерну экземпляра;
//   • getSolidMesh    — «сплошной» меш с боковыми стенами для одиночных
//                       тайлов (превью, анимация падения);
// ============================================
import { TILE_DEFINITIONS } from '@fiefdom/shared/core/tileData';
import type { Tile } from '@fiefdom/shared/core/types';
import { clearTileBundleCache, getTileBundle } from '@/core/geometry/geometryBundleCache';
import { resolveTileSeed } from '@/core/geometry/geometryParams';
import { GEOMETRY_PARAMS } from '@/core/geometry/loadedGeometryParams';
import { getTileModel } from './models/tileModelRegistry';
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
export function getBundle(templateId: string, geometrySeed?: string): TileBundle | null {
  const def = definitions.get(templateId);
  if (!def) return null;
  const tile = geometrySeed === undefined ? def : { ...def, geometrySeed };
  const key = JSON.stringify([templateId, resolveTileSeed(tile, GEOMETRY_PARAMS)]);
  if (failed.has(key)) return null;

  try {
    const monasteryModel = def.features.some(feature => feature.type === 'monastery')
      ? getTileModel('monastery').metadata : undefined;
    return getTileBundle(tile, GEOMETRY_PARAMS, monasteryModel);
  } catch (error) {
    // Один сломанный тайл не должен ронять всю доску
    failed.add(key);
    console.error(`❌ [tileBundles] Не удалось построить геометрию тайла ${templateId}:`, error);
    return null;
  }
}

// ============================================
// 🧊 СПЛОШНОЙ МЕШ (с боковыми стенами)
// ============================================
const solidMeshes = new WeakMap<TileBundle, TileMeshData>();

/**
 * Меш тайла с боковыми стенами и подложкой: выглядит цельным блоком
 * при взгляде сбоку. Нужен одиночным тайлам (превью, падение) — на доске
 * стены на стыках скрыты соседями и не строятся.
 * У модели один уровень основания для всех клеток. Локальный рельеф
 * в превью тоже можно кэшировать по бандлу, без привязки к клетке.
 */
export function getSolidMesh(bundle: TileBundle): TileMeshData {
  const cached = solidMeshes.get(bundle);
  if (cached) return cached;

  const mesh = buildTileMesh(bundle.geometry, bundle.features, {
    ...bundle.meshParams,
    boundaryWalls: true,
  }, { fields: bundle.geometry.monastery && bundle.fieldsOmitted ? 'terrain' : 'flat' });
  solidMeshes.set(bundle, mesh);
  return mesh;
}

/** Данные партии освобождаются при уходе с доски, GPU-буферы принадлежат слоям сцены. */
export function clearBoardBundles(): void {
  failed.clear();
  clearTileBundleCache();
}