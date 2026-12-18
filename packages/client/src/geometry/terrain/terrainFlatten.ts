/**
 * Локальное выравнивание поля вокруг центра тайла. Целевая отметка
 * вычисляется из параметров рельефа и одинакова для всех экземпляров модели.
 */
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import { featureFactor } from './terrain';
import type { MeshParams } from '../tile/tileMesh';
import type { TileGeometryResult } from '../tile/types';

export interface TerrainFlatten {
    readonly x: number;
    readonly z: number;
    readonly radius: number;
    readonly fade: number;
    readonly targetY: number;
    readonly strength: number;
}

export function terrainGroundY(params: MeshParams, groundLevel: number): number {
    return params.baseHeight + params.heights.field +
        (params.terrain.enabled ? params.terrain.amplitude * groundLevel : 0);
}

export function tileTerrainFlatten(
    geometry: TileGeometryResult, params: MeshParams, col = 0, row = 0
): TerrainFlatten | undefined {
    const site = geometry.monastery;
    if (!site?.radius || !site.flattenStrength || !params.terrain.enabled || params.terrain.amplitude <= 0) return;
    return {
        x: col * TILE_SIZE, z: row * TILE_SIZE,
        radius: site.radius, fade: site.flattenFade,
        targetY: terrainGroundY(params, site.groundLevel), strength: site.flattenStrength,
    };
}

export function flattenTerrainHeight(area: TerrainFlatten, x: number, z: number, height: number): number {
    const dx = x - area.x, dz = z - area.z;
    const edge = TILE_SIZE / 2 - Math.max(Math.abs(dx), Math.abs(dz));
    if (edge <= 0) return height;
    const distance = Math.hypot(dx, dz);
    if (distance >= area.radius + area.fade) return height;
    // На шве соседние тайлы должны видеть исходную высоту, даже когда
    // большой радиус выравнивания доходит до границы клетки.
    const weight = featureFactor(edge, 10) *
        (1 - featureFactor(distance - area.radius, area.fade)) * area.strength;
    return height + (area.targetY - height) * weight;
}
