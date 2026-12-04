/** Настройки сцены доски: качество, свет и уровни поверхностей. */
import { GEOMETRY_PARAMS } from '@/geometry/config/loadedGeometryParams';
import { resolveMeshParams, type MeshParams } from '@/geometry/tile/tileMesh';

export const BOARD_QUALITY = {
  desktop: { dpr: 1.5, shadowSize: 2048 },
  mobile: { dpr: 1.25, shadowSize: 1024 },
} as const;

export const BOARD_LIGHT = {
  exposure: 1.15,
  sky: '#e0ecff',
  ground: '#998b74',
  fillIntensity: 1.05,
  sun: '#ffe3b5',
  sunIntensity: 1.8,
  sunDirection: [-1.2, 1.8, 0.95],
  shadowDepthOffset: 0.025,
  shadowNormalBias: 0.035,
  shadowIntensity: 0.87,
} as const;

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
