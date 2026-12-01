import type { Point } from '@fiefdom/shared/core/geometry.types';
import { multiPolygonContainsPoint } from './geometryPointInPolygon';
import { DEFAULT_SHAPE_PARAMS } from './generators/shapeParams';
import { HALF, rotatePoint } from './generators/sides';
import { monasteryEntrance, monasteryFootprint, monasteryRoadInset, type FoundationRect } from './monasteryPlacement';
import { tileToWorld } from './regionStitch';
import { featureFactor, terrainFieldFor } from './terrain';
import { distanceToSegments } from './terrainSurface';
import type { MeshParams } from './tileMesh';
import type { TileGeometryResult } from './types';

const FADE = 10;
const PORTAL_FADE = 6;
// Глубина в единицах GLB. На столько рендерер опускает нижние края стен от начала координат.
export const MONASTERY_SKIRT = 0.1;

export interface TileLocation {
    readonly col: number;
    readonly row: number;
    readonly rotation: number;
}

export interface MonasteryGround {
    readonly key: string;
    readonly tileX: number;
    readonly tileZ: number;
    readonly modelY: number;
    adjustField(x: number, z: number, height: number): number;
    roadHeight(x: number, z: number): number;
}

/** Границы стен нефа, восточного крыла и колокольни в monastery.glb. */
const supports: readonly FoundationRect[] = [
    [[-0.3885, -0.152], [-0.0285, 0.323]],
    [[-0.0385, -0.232], [0.3885, 0.018]],
    [[-0.1815, -0.318], [-0.0155, -0.152]],
];

/** Общий профиль высот для здания, подъездной дороги и объединённого меша поля. */
export function createMonasteryGround(
    geometry: TileGeometryResult, params: MeshParams, { col, row, rotation }: TileLocation
): MonasteryGround | undefined {
    const site = geometry.monastery;
    const terrain = params.terrain;
    if (!site || !terrain.enabled || terrain.amplitude <= 0) return undefined;

    const { flattenStrength } = site;
    const fieldY = params.baseHeight + params.heights.field;
    const roadY = params.baseHeight + params.heights.road;
    const field = terrainFieldFor(terrain);
    const fields = geometry.fields.fieldPolygons;
    const world = ([x, z]: Point) => tileToWorld(col, row, rotation, x, z);
    const [tileX, tileZ] = world([0, 0]);
    const segments: number[] = [];
    // Исходное поле уже выравнивается у внутренних границ, например вдоль дороги.
    // Стыки тайлов пропускаем, как и при построении объединённого меша поля.
    for (const polygon of fields) {
        for (const ring of polygon) {
            for (let i = 0; i < ring.length; i++) {
                const a = ring[i], b = ring[(i + 1) % ring.length];
                if ([0, 1].some(axis =>
                    Math.abs(Math.abs(a[axis]) - HALF) < 1e-6 && Math.abs(a[axis] - b[axis]) < 1e-6
                )) continue;
                segments.push(...a, ...b);
            }
        }
    }

    // Измеряем исходную высоту поля под повёрнутым основанием, пропуская точки на дорогах.
    const [[left, near], [right, far]] = monasteryFootprint(site.size, 0, 0, 0);
    let sum = 0;
    let count = 0;
    for (let i = 0; i < 7; i++) {
        for (let j = 0; j < 7; j++) {
            const [x, z] = rotatePoint([left + (right - left) * (i + 0.5) / 7, near + (far - near) * (j + 0.5) / 7], site.turn);
            if (!multiPolygonContainsPoint(fields, [x, z])) continue;
            const distance = distanceToSegments(x, z, segments);
            sum += field.elevation(...world([x, z])) * featureFactor(distance, terrain.featureFade);
            count++;
        }
    }
    const lift = count ? terrain.amplitude * sum / count : 0;
    const average = fieldY + lift;

    const bounds = supports.map(rect => {
        const [a, b] = rect.map(([x, z]) => world(rotatePoint([x * site.size, z * site.size], site.turn)));
        return { minX: Math.min(a[0], b[0]), maxX: Math.max(a[0], b[0]), minZ: Math.min(a[1], b[1]), maxZ: Math.max(a[1], b[1]) };
    });
    function weight(x: number, z: number): number {
        // Плавно сводим деформацию к нулю перед границей соседнего тайла.
        const edge = HALF - Math.max(Math.abs(x - tileX), Math.abs(z - tileZ));
        if (edge <= 0 || !flattenStrength) return 0;
        let distance = Infinity;
        for (const b of bounds) {
            distance = Math.min(distance, Math.hypot(Math.max(0, b.minX - x, x - b.maxX), Math.max(0, b.minZ - z, z - b.maxZ)));
        }
        return flattenStrength * featureFactor(edge, FADE) * (1 - featureFactor(distance, FADE));
    }

    // Ставим начало координат модели на высоту выровненного поля. Ограничиваем подъём,
    // чтобы нижние края стен доставали до исходного рельефа даже на крутом склоне или при уменьшении модели.
    const levelY = Math.min(average, fieldY + site.size * MONASTERY_SKIRT);
    const entrance = site.roadId ? world(monasteryEntrance(site.size, site.turn)) : undefined;
    // При слабом выравнивании плавно поднимаем порог от исходной высоты дороги к средней высоте поля.
    const approach = featureFactor(flattenStrength, DEFAULT_SHAPE_PARAMS.monastery.flattenStrength);
    const modelY = entrance ? roadY + (levelY - roadY) * approach : levelY;
    const [rightX, rightZ] = world(rotatePoint([1, 0], site.turn));
    const tangentX = rightX - tileX, tangentZ = rightZ - tileZ;
    const lane = site.roadId ? geometry.tessellation.lines.get(site.roadId) : undefined;
    const end = lane ? lane.center.length - 1 : -1;
    const halfWidth = lane && end >= 0
        ? Math.hypot(lane.left[end][0] - lane.right[end][0], lane.left[end][1] - lane.right[end][1]) / 2
        : 0;
    const inset = monasteryRoadInset(site.size);

    // Выравниваем тропу по всей ширине у порога, чтобы после триангуляции её края тоже совпали с высотой входа.
    function meetPortal(x: number, z: number, height: number): number {
        if (!entrance || !flattenStrength) return height;
        const dx = x - entrance[0], dz = z - entrance[1];
        const across = Math.max(0, Math.abs(dx * tangentX + dz * tangentZ) - halfWidth);
        const along = Math.max(0, Math.abs(dz * tangentX - dx * tangentZ) - inset);
        const blend = 1 - featureFactor(Math.hypot(across, along), PORTAL_FADE);
        return height + (modelY - height) * blend;
    }

    return {
        key: JSON.stringify([tileX, tileZ, site.size, site.turn, rotation, site.flattenStrength, lift]),
        tileX, tileZ,
        modelY,
        adjustField: (x, z, height) => meetPortal(x, z, height + (average - height) * weight(x, z)),
        roadHeight: (x, z) => meetPortal(x, z, roadY + lift * weight(x, z)),
    };
}
