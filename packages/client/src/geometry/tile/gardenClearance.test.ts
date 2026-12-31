/** Проверяет отступы реальной модели сада от границ тайла и городских укреплений. */
/// <reference types="node" />
import { readFile } from 'node:fs/promises';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { expect, it } from 'vitest';
import { getTileDefinitions } from '@fiefdom/shared/content/tileData';
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import type { Point, Polygon } from '@fiefdom/shared/geometry/types';
import { rotatePoint } from '@fiefdom/shared/game/tileUtils';
import { prepareModel } from '@/renderer3d/models/modelLoader';
import { tileModels } from '@/renderer3d/tiles/tileModelRegistry';
import { GEOMETRY_PARAMS } from '../config/loadedGeometryParams';
import { generateTileGeometry } from './generateTileGeometry';
import { signedDistanceToPolygon } from './spots';
import { buildCityRegions, collectCityRefs, type CityRegionTile } from '../city/cityRegions';
import { buildCityWallModels } from '../city/walls/cityWalls';
import { boundsOverlap, ringBounds, ringsTouch } from '../math/ringOverlap';
import { intersectPolygons } from '../math/booleanOps';
import { getPortSide, NEIGHBOR_OFFSETS } from '@fiefdom/shared/game/portUtils';
import { getTileBundle } from '../cache/geometryBundleCache';
import { resolveMeeplePlacement } from '@/renderer3d/props/meeple/spotUtils';
import { localToWorld } from '@/renderer3d/board/boardMath';

const params = GEOMETRY_PARAMS;
const gardenTiles = getTileDefinitions().filter(tile => tile.garden);
const cap = getTileDefinitions().find(tile => tile.id === 'tile_CFFF')!;
const namedSeeds = [null, 'baseline', 'near', 'garden', 'lot', 'placement', 'garden-fit'];
const seeds = [...namedSeeds, ...Array.from({ length: 256 }, (_, index) => `garden-clearance-${index}`)];
const rotations = [0, 90, 180, 270] as const;
const minimumGap = 4;

function cityPolygons(tile: (typeof gardenTiles)[number], seed: string | null): Polygon[] {
    const { features, result } = generateTileGeometry({ ...tile, geometrySeed: seed ?? tile.id }, params, {
        noiseEnabled: seed !== null, gardenBounds: bounds,
    });
    return features.filter(feature => feature.type === 'city')
        .flatMap(feature => result.tessellation.areas.get(feature.id) ?? []);
}

function clearance(footprint: Polygon, polygons: readonly Polygon[]): number {
    let gap = Infinity;
    for (const polygon of polygons) {
        if (polygon.some(ring => ringsTouch(footprint[0], ring))) return 0;
        for (const [x, z] of footprint[0]) gap = Math.min(gap, -signedDistanceToPolygon(x, z, polygon));
        for (const ring of polygon) {
            for (const [x, z] of ring) gap = Math.min(gap, -signedDistanceToPolygon(x, z, footprint));
        }
    }
    return gap;
}

function completedWalls(tile: (typeof gardenTiles)[number], seed: string | null, rotation: 0 | 90 | 180 | 270) {
    const placed = (definition: typeof tile, col: number, row: number, angle: number): CityRegionTile => {
        const geometrySeed = seed !== null && definition !== tile ? `${seed}/${col},${row}` : seed ?? definition.id;
        const { features, result } = generateTileGeometry({
            ...definition, geometrySeed,
        }, params, { noiseEnabled: seed !== null, gardenBounds: bounds });
        return { key: `${col},${row}`, col, row, rotation: angle, tileId: definition.id, ...collectCityRefs({ features, geometry: result }) };
    };
    const sides = tile.features.filter(feature => feature.type === 'city')
        .flatMap(feature => feature.ports.filter(port => port % 3 === 1).map(getPortSide));
    const board = [placed(tile, 0, 0, rotation)];
    for (const side of sides) {
        const worldSide = (side + rotation / 90) % 4;
        const { dx, dy } = NEIGHBOR_OFFSETS[worldSide];
        board.push(placed(cap, dx, dy, (worldSide * 90 + 180) % 360));
    }
    const regions = buildCityRegions(board);
    expect(regions.every(region => region.closed), `${tile.id} ${seed} ${rotation}`).toBe(true);
    const models = buildCityWallModels(regions, { ...params.walls, enabled: true });
    expect(models).toHaveLength(regions.length);
    return models;
}

function wallClearance(footprint: Polygon, walls: ReturnType<typeof completedWalls>) {
    const footprintBounds = ringBounds(footprint[0]);
    let gap = Infinity;
    for (const { mesh: { positions, indices } } of walls) {
        for (let i = 0; i < indices.length; i += 3) {
            const triangle: Point[] = [indices[i], indices[i + 1], indices[i + 2]]
                .map(index => [positions[index * 3], positions[index * 3 + 2]]);
            if (!boundsOverlap(footprintBounds, ringBounds(triangle), gap)) continue;
            gap = Math.min(gap, clearance(footprint, [[triangle]]));
            if (gap <= 0) return gap;
        }
    }
    return gap;
}

async function loadGardenBounds() {
    const bytes = await readFile(new URL('../../../public/models/garden_01.glb', import.meta.url));
    const { scene } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
    const { geometry, metadata: { bounds } } = prepareModel(scene, tileModels.garden);
    geometry.dispose();
    return bounds;
}

const bounds = await loadGardenBounds();
const modelCorners: Point[] = [
    [bounds.min[0], bounds.min[2]], [bounds.max[0], bounds.min[2]],
    [bounds.max[0], bounds.max[2]], [bounds.min[0], bounds.max[2]],
];

function gardenFootprint(tile: (typeof gardenTiles)[number], size: number, rotation: 0 | 90 | 180 | 270): Polygon {
    const garden = tile.garden!;
    const angle = garden.rotation * Math.PI / 180;
    const corners: Point[] = modelCorners.map(([x, z]) => {
        const { x: cx, y: cz } = garden.position;
        const world = rotatePoint(
            cx + size * (x * Math.cos(angle) - z * Math.sin(angle)),
            cz + size * (x * Math.sin(angle) + z * Math.cos(angle)),
            rotation,
        );
        return [world.x, world.y];
    });
    return [[...corners, corners[0]]];
}

it('основание GLB центрировано и опускается ниже уровня грунта', () => {
    expect(gardenTiles).toHaveLength(8);
    expect(bounds.min[0]).toBeCloseTo(-bounds.max[0], 6);
    expect(bounds.min[2]).toBeCloseTo(-bounds.max[2], 6);
    expect(bounds.min[1]).toBeLessThan(0);
    expect(bounds.max[1]).toBeGreaterThan(0);
    const worldScale = TILE_SIZE * params.garden.scale;
    expect((bounds.max[0] - bounds.min[0]) * worldScale).toBeCloseTo(21);
    expect((bounds.max[2] - bounds.min[2]) * worldScale).toBeCloseTo(21);
});

it.each(gardenTiles)('$id сохраняет опору аббата при изменении размера и повороте тайла', tile => {
    for (const size of [30, 60]) {
        const bundle = getTileBundle({ ...tile, geometrySeed: 'abbot-anchor' }, {
            ...params, garden: { ...params.garden, scale: size / TILE_SIZE },
        }, undefined, bounds);
        const site = bundle.mesh.modelSites?.find(site => site.kind === 'garden');
        expect(site?.worldScale).toBe(size);
        const garden = bundle.geometry.garden!;
        expect(bundle.spots.get('garden')).toEqual({ meeple: [garden.x, garden.z], clearance: Infinity, method: 'anchor' });
        for (const field of tile.features.filter(feature => feature.type === 'field')) {
            const spot = bundle.spots.get(field.id);
            if (!spot) continue;
            expect(signedDistanceToPolygon(...spot.meeple, garden.footprint)).toBeLessThan(0);
        }
        const anchor = resolveMeeplePlacement(bundle, 'garden', 'garden', undefined)!;
        expect(anchor.surfaceY).toBe(site?.y);
        for (const rotation of rotations) {
            const world = localToWorld(2, 1, rotation, anchor.local);
            const { x, y } = rotatePoint(tile.garden!.position.x, tile.garden!.position.y, rotation);
            expect(world.x).toBeCloseTo(2 * TILE_SIZE + x);
            expect(world.z).toBeCloseTo(TILE_SIZE + y);
        }
    }
});

it.each(gardenTiles.filter(tile => tile.features.some(feature => feature.type === 'road')))(
    '$id сохраняет ленту дороги вне футпринта GLB',
    tile => {
        for (const seed of namedSeeds) {
            const { result } = generateTileGeometry({ ...tile, geometrySeed: seed ?? tile.id }, params, {
                gardenBounds: bounds, noiseEnabled: seed !== null,
            });
            expect(result.invalidRoads).toBeUndefined();
            const [expected] = gardenFootprint(tile, TILE_SIZE * params.garden.scale, 0);
            const [actual] = result.garden!.footprint;
            for (const [i, point] of actual.entries()) {
                expect(point[0]).toBeCloseTo(expected[i][0]);
                expect(point[1]).toBeCloseTo(expected[i][1]);
            }
            for (const road of result.clipping.clippedLines.values()) {
                expect(intersectPolygons(road, [result.garden!.footprint])).toEqual([]);
            }
        }
    },
);

it('изгибает дорогу от близкого повёрнутого сада при генерации бандла', () => {
    const straight = gardenTiles.find(tile => tile.id === 'tile_RFRF-G')!;
    const tile = { ...straight, geometrySeed: 'garden-close-5', garden: { position: { x: -21, y: 0 }, rotation: 30 } };
    const control = getTileBundle({ ...tile, garden: undefined }, params);
    const controlAxis = control.geometry.tessellation.lines.get('road_ns')!.center;
    expect(controlAxis[Math.floor(controlAxis.length / 2)][0]).toBeLessThan(0);
    const bundle = getTileBundle(tile, params, undefined, bounds);
    const axis = bundle.geometry.tessellation.lines.get('road_ns')!.center;
    expect(axis[Math.floor(axis.length / 2)][0]).toBeGreaterThan(0);
    expect(intersectPolygons(bundle.geometry.clipping.clippedLines.get('road_ns')!, [bundle.geometry.garden!.footprint])).toEqual([]);
});

it.each(gardenTiles)('$id сохраняет зазор до края и города', tile => {
    // Проверяем рабочий пресет 60 и уменьшенный сад. В Geometry Lab размер
    // можно поднять выше рабочего значения для проверки отдельных моделей.
    for (const size of [30, 60]) {
        for (const rotation of rotations) {
            const [corners] = gardenFootprint(tile, size, rotation);
            const edge = Math.min(...corners.map(([x, z]) => TILE_SIZE / 2 - Math.max(Math.abs(x), Math.abs(z))));
            expect(edge, `${size}/${rotation}`).toBeGreaterThanOrEqual(minimumGap);
        }
        const footprint = gardenFootprint(tile, size, 0);
        for (const seed of seeds) expect(clearance(footprint, cityPolygons(tile, seed)), String(seed)).toBeGreaterThanOrEqual(minimumGap);
    }
});

it.each(gardenTiles.filter(tile => tile.features.some(feature => feature.type === 'city')))('$id сохраняет зазор до стен и башен', tile => {
    for (const rotation of rotations) {
        const footprint = gardenFootprint(tile, 60, rotation);
        for (const seed of seeds) {
            const walls = completedWalls(tile, seed, rotation);
            expect(wallClearance(footprint, walls), `${seed}/${rotation}`).toBeGreaterThanOrEqual(minimumGap);
        }
    }
}, 20_000);
