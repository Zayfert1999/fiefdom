/** Проверяет повторяемость и отступы природных пропсов на базовой колоде. */
import { describe, expect, it } from 'vitest';
import { TILE_DEFINITIONS } from '@fiefdom/shared/content/tileData';
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import { getTileBundle } from '../cache/geometryBundleCache';
import { parseGeometryParams, resolveGeometryParams, serializeGeometryParams } from '../config/geometryParams';
import { GEOMETRY_PARAMS } from '../config/loadedGeometryParams';
import { monasteryModel } from '../monasteryModel.fixture';
import { placeNature } from './naturePlacement';
import { signedDistanceToPolygon } from './spots';

const models = { trees: [{ radius: 0.1 }], bushes: [{ radius: 0.06 }], rocks: [{ radius: 0.04 }] };

describe('природные пропсы', () => {
    it('восстанавливает композицию из зерна и оставляет зазор вокруг реальных контуров колоды', () => {
        const params = GEOMETRY_PARAMS;
        const { clearance } = params.nature;
        const curb = params.roadCurbs.widthRatio * params.shapes.road.width;
        const wall = Math.max((params.walls.wall.width + params.walls.gate.extraDepth) / 2,
            params.walls.tower.radius, params.walls.gate.towerRadius);
        const counts = new Set<number>();
        let changed = 0;
        for (const tile of TILE_DEFINITIONS) {
            const bundle = getTileBundle(tile, params, monasteryModel);
            const { geometry } = bundle;
            const seed = `test:${tile.id}:1`;
            const sites = placeNature(bundle, params, models, seed);
            expect(placeNature(bundle, params, models, seed)).toEqual(sites);
            if (JSON.stringify(placeNature(bundle, params, models, `test:${tile.id}:2`)) !== JSON.stringify(sites)) changed++;
            counts.add(sites.length);
            const cities = bundle.features.filter(feature => feature.type === 'city')
                .flatMap(feature => geometry.tessellation.areas.get(feature.id) ?? []);
            const roads = [...geometry.clipping.clippedLines.values()].flat()
                .concat(geometry.decorations.plazas.map(ring => [ring]));
            for (const [index, site] of sites.entries()) {
                const { x, z, radius } = site;
                expect(Math.max(Math.abs(x), Math.abs(z)) + radius).toBeLessThanOrEqual(TILE_SIZE * (0.5 - clearance.tileEdge));
                expect(bundle.fieldPolygons.some(({ polygon }) => signedDistanceToPolygon(x, z, polygon) >= radius)).toBe(true);
                for (const polygon of roads) {
                    expect(signedDistanceToPolygon(x, z, polygon)).toBeLessThanOrEqual(-radius - clearance.road * TILE_SIZE - curb);
                }
                for (const polygon of cities) {
                    expect(signedDistanceToPolygon(x, z, polygon)).toBeLessThanOrEqual(-radius - clearance.city * TILE_SIZE - wall);
                }
                if (geometry.monastery?.footprint) {
                    expect(signedDistanceToPolygon(x, z, geometry.monastery.footprint))
                        .toBeLessThanOrEqual(-radius - clearance.monastery * TILE_SIZE);
                }
                for (const { meeple: [mx, mz] } of bundle.spots.values()) {
                    expect(Math.hypot(x - mx, z - mz)).toBeGreaterThanOrEqual(radius + params.spots.meepleRadius + clearance.meeple * TILE_SIZE);
                }
                for (const other of sites.slice(0, index)) {
                    expect(Math.hypot(x - other.x, z - other.z)).toBeGreaterThan(radius + other.radius);
                }
            }
        }
        expect(counts.has(0)).toBe(true);
        expect(Math.max(...counts)).toBeGreaterThan(2);
        expect(changed).toBeGreaterThan(5);
    });

    it('сохраняет диапазоны в пресете и позволяет скрыть все пропсы', () => {
        const params = resolveGeometryParams({
            ...GEOMETRY_PARAMS, nature: { enabled: false, trees: { count: [5, 2], scale: [0.7, 1.1] } },
        });
        const restored = parseGeometryParams(JSON.parse(serializeGeometryParams(params)));
        expect(restored.warnings).toEqual([]);
        expect(restored.params.nature).toEqual(params.nature);
        expect(params.nature.trees.count).toEqual([2, 5]);
        const bundle = getTileBundle(TILE_DEFINITIONS[0], params, monasteryModel);
        expect(placeNature(bundle, params, models)).toEqual([]);
    });
});
