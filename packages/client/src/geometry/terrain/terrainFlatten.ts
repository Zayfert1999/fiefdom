/** Выравнивание поля по повёрнутым основаниям зданий в мировых координатах. */
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import type { Point, Polygon } from '@fiefdom/shared/geometry/types';
import { ringBounds } from '../math/ringOverlap';
import { tileToWorld } from '../regions/regionStitch';
import { signedDistanceToPolygon } from '../tile/spots';
import { featureFactor } from './terrain';
import type { MeshParams } from '../tile/tileMesh';
import type { TileGeometryResult } from '../tile/types';

export interface TerrainFlatten {
    readonly footprint: Polygon;
    readonly bounds: ReturnType<typeof ringBounds>;
    readonly tileCenter: Point;
    readonly fade: number;
    readonly targetY: number;
    readonly strength: number;
}

export function terrainGroundY(params: MeshParams, groundLevel: number): number {
    return params.baseHeight + params.heights.field +
        (params.terrain.enabled ? params.terrain.amplitude * groundLevel : 0);
}

export function tileTerrainFlattenAreas(
    geometry: TileGeometryResult, params: MeshParams, col = 0, row = 0, rotation = 0
): TerrainFlatten[] {
    if (!params.terrain.enabled || params.terrain.amplitude <= 0) return [];

    const tileCenter = tileToWorld(col, row, rotation, 0, 0);
    const [x, z] = tileCenter;
    const half = TILE_SIZE / 2;
    const areas: TerrainFlatten[] = [];
    for (const site of [geometry.monastery, geometry.garden]) {
        if (!site?.footprint || !site.flattenStrength) continue;
        const footprint = site.footprint.map(ring => ring.map(([u, v]) => tileToWorld(col, row, rotation, u, v)));
        const { minX, maxX, minY, maxY } = ringBounds(footprint[0]);
        const fade = site.flattenFade;
        const bounds = {
            minX: Math.max(x - half, minX - fade), maxX: Math.min(x + half, maxX + fade),
            minY: Math.max(z - half, minY - fade), maxY: Math.min(z + half, maxY + fade),
        };
        areas.push({ footprint, bounds, tileCenter, fade,
            targetY: terrainGroundY(params, site.groundLevel), strength: site.flattenStrength });
    }
    return areas;
}

export function terrainFlattenWeight(area: TerrainFlatten, x: number, z: number): number {
    const { minX, minY, maxX, maxY } = area.bounds;
    if (x < minX || x > maxX || z < minY || z > maxY) return 0;
    const [tileX, tileZ] = area.tileCenter;
    const edge = TILE_SIZE / 2 - Math.max(Math.abs(x - tileX), Math.abs(z - tileZ));
    if (edge <= 0) return 0;

    const distance = -signedDistanceToPolygon(x, z, area.footprint);
    const footprintWeight = distance <= 0 ? 1 : 1 - featureFactor(distance, area.fade);
    // На шве соседние тайлы должны видеть исходную высоту.
    return footprintWeight * featureFactor(edge, 10) * area.strength;
}

/** Общая доля выравнивания для высоты и окраски. Пересечение не зависит от приоритета здания. */
export function blendTerrainFlatten(areas: readonly TerrainFlatten[], x: number, z: number) {
    let retained = 1;
    let total = 0;
    let target = 0;
    for (const area of areas) {
        const weight = terrainFlattenWeight(area, x, z);
        retained *= 1 - weight;
        total += weight;
        target += area.targetY * weight;
    }
    // Целевая высота — средняя по весам, исходный рельеф сохраняет произведение остаточных долей.
    return total > 0 ? { targetY: target / total, weight: 1 - retained } : undefined;
}
