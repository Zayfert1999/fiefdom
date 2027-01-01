/** Проверяет фонтан и размещение природных пропсов на базовой колоде с геометрией из игровых GLB. */
/// <reference types="node" />
import { readFile } from 'node:fs/promises';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { getTileDefinition, getTileDefinitions } from '@fiefdom/shared/content/tileData';
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import { getTileBundle } from '../cache/geometryBundleCache';
import { parseGeometryParams, serializeGeometryParams } from '../config/geometryParams';
import { GEOMETRY_PARAMS } from '../config/loadedGeometryParams';
import { monasteryModel } from '../monasteryModel.fixture';
import { placeNature } from './naturePlacement';
import { signedDistanceToPolygon } from './spots';
import { prepareModel, type ModelDefinition } from '@/renderer3d/models/modelLoader';
import { decorBounds, decorRadius, decorWorldScale, junctionFootprint, modelFootprintRadius } from './decorBounds';
import { townCenterProps } from '../city/town/cityTown';
import { natureModels, tileModels } from '@/renderer3d/tiles/tileModelRegistry';
import { localToWorld } from '@/renderer3d/board/boardMath';
import { tileYaw } from './tileMesh';

const loader = new GLTFLoader();
async function load(model: ModelDefinition) {
    const file = await readFile(new URL(`../../../public/${model.url.slice(model.url.indexOf('models/'))}`, import.meta.url));
    const { scene } = await loader.parseAsync(Uint8Array.from(file).buffer, '');
    const prepared = prepareModel(scene, model);
    return { ...prepared, radius: modelFootprintRadius(prepared.metadata.bounds) };
}
const loadCategory = (definitions: Record<string, ModelDefinition>) =>
    Promise.all(Object.entries(definitions).map(async ([name, definition]) => ({ name, ...await load(definition) })));
const models = {
    trees: await loadCategory(natureModels.trees),
    bushes: await loadCategory(natureModels.bushes),
    rocks: await loadCategory(natureModels.rocks),
};
const bundleFor = (id: string) => {
    const tile = getTileDefinition(id);
    if (!tile) throw new Error(id);
    return getTileBundle({ ...tile, geometrySeed: tile.id }, GEOMETRY_PARAMS, monasteryModel);
};

it('фонтан опирается на центр основания и использует камень и воду', async () => {
    const { geometry, metadata: { bounds } } = await load(tileModels.fountain);
    expect(bounds).toEqual(decorBounds.fountain);
    expect(decorWorldScale('fountain', GEOMETRY_PARAMS.decor) * (bounds.max[0] - bounds.min[0])).toBeCloseTo(0.12 * TILE_SIZE);
    expect(bounds.min).toEqual([expect.closeTo(-0.06, 6), 0, expect.closeTo(-0.06, 6)]);
    expect(bounds.max).toEqual([expect.closeTo(0.06, 6), expect.closeTo(0.047, 6), expect.closeTo(0.06, 6)]);
    const colors = geometry.getAttribute('aPaintColor');
    expect(new Set(Array.from({ length: colors.count }, (_, i) => colors.getX(i))).size).toBe(2);
    geometry.dispose();
});

describe('природные пропсы', () => {
    it('восстанавливает композицию из зерна и оставляет зазор вокруг реальных контуров колоды', () => {
        const params = GEOMETRY_PARAMS;
        const { clearance } = params.nature;
        const curb = params.roadCurbs.widthRatio * params.shapes.road.width;
        const wall = Math.max((params.walls.wall.width + params.walls.gate.extraDepth) / 2,
            params.walls.tower.radius, params.walls.gate.towerRadius);
        const counts = new Set<number>();
        let changed = 0;
        for (const tile of getTileDefinitions()) {
            const bundle = getTileBundle({ ...tile, geometrySeed: tile.id }, params, monasteryModel);
            const { geometry } = bundle;
            const seed = `test:${tile.id}:1`;
            const sites = placeNature(bundle, params, models, seed);
            expect(placeNature(bundle, params, models, seed)).toEqual(sites);
            if (JSON.stringify(placeNature(bundle, params, models, `test:${tile.id}:2`)) !== JSON.stringify(sites)) changed++;
            counts.add(sites.length);
            const cities = bundle.features.filter(feature => feature.type === 'city')
                .flatMap(feature => geometry.tessellation.areas.get(feature.id) ?? []);
            const roads = [...geometry.clipping.clippedLines.values()].flat()
                .concat(geometry.decorations.junctionRings.map(ring => [ring]));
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
        const nature = { ...GEOMETRY_PARAMS.nature, enabled: false, trees: { count: [2, 20], scale: [0.1, 4] } };
        const params = parseGeometryParams({ ...GEOMETRY_PARAMS, nature }).params;
        const restored = parseGeometryParams(JSON.parse(serializeGeometryParams(params)));
        expect(restored.warnings).toEqual([]);
        expect(restored.params.nature).toEqual(params.nature);
        expect(params.nature).toEqual(nature);
        expect(placeNature(bundleFor('tile_FFFF-M'), params, models)).toEqual([]);
    });

    it('отклоняет неполные и некорректные секции с путём до поля', () => {
        const { nature } = GEOMETRY_PARAMS;
        for (const count of [[5, 2], [-1, 2], [1.5, 3], [0, Infinity], undefined]) {
            expect(() => parseGeometryParams({ ...GEOMETRY_PARAMS, nature: { ...nature, trees: { ...nature.trees, count } } }))
                .toThrow('nature.trees.count');
        }
        expect(() => parseGeometryParams({ ...GEOMETRY_PARAMS, nature: { ...nature, rocks: { count: [0, 0], scale: [0, 1] } } }))
            .toThrow('nature.rocks.scale');
        expect(() => parseGeometryParams({ ...GEOMETRY_PARAMS, nature: { ...nature, clearance: { ...nature.clearance, road: -1 } } }))
            .toThrow('nature.clearance.road');
    });

    it('читает масштаб и атрибуты Painterly всех 12 моделей', () => {
        const treeHeights = { tree_oak: 0.22, tree_poplar: 0.26, tree_pine: 0.24, tree_branching: 0.20 };
        expect(Object.values(models).flat()).toHaveLength(12);
        for (const [category, entries] of Object.entries(models)) for (const { name, geometry, metadata: { bounds } } of entries) {
            const dimensions = bounds.max.map((value, i) => value - bounds.min[i]);
            expect(dimensions.every(value => Number.isFinite(value) && value > 0 && value < 1)).toBe(true);
            expect(bounds.min[1]).toBeCloseTo(0, 6);
            const [low, high] = category === 'bushes' ? [0.035, 0.065] : [0.02, 0.07];
            if (category === 'trees') expect(dimensions[1]).toBeCloseTo(treeHeights[name as keyof typeof treeHeights], 6);
            else {
                expect(dimensions[1]).toBeGreaterThanOrEqual(low - 1e-6);
                expect(dimensions[1]).toBeLessThanOrEqual(high + 1e-6);
            }
            const count = geometry.getAttribute('position').count;
            expect(geometry.getAttribute('normal').count).toBe(count);
            expect(geometry.getAttribute('aPaintColor').count).toBe(count);
            expect(geometry.getAttribute('aPaintSurface').count).toBe(count);
        }
    });

    it('оставляет зазор вокруг реальных габаритов четырёх моделей перекрёстка', async () => {
        const kinds = ['well_open', 'well_bucket', 'well_roof', 'signpost'] as const;
        const assets = new Map(await Promise.all(kinds.map(async kind => [kind, await load(tileModels[kind])] as const)));
        const params = GEOMETRY_PARAMS;
        const crossroads = bundleFor('tile_RRRR');
        const open = bundleFor('tile_FFFF-M');
        for (const kind of kinds) {
            const junction = (kind === 'signpost' ? bundleFor('tile_FRRR') : crossroads).geometry.junctionProps?.[0];
            if (!junction) throw new Error(`Нет перекрёстка для ${kind}`);
            const model = assets.get(kind)!;
            expect(model.metadata.bounds).toEqual(decorBounds[kind]);
            const scale = junction.worldScale;
            if (kind !== 'signpost') {
                const [citySite] = townCenterProps([{ x: 0, z: 0, radius: 6, kind: 'secondary' }], 'test', params.town.centerProps, params.decor);
                expect(citySite.worldScale).toBe(scale);
            }
            const reference = assets.get(kind === 'signpost' ? 'signpost' : 'well_open')!;
            expect(scale * (reference.metadata.bounds.max[0] - reference.metadata.bounds.min[0])).toBeCloseTo(kind === 'signpost' ? 9 : 6);
            const radius = model.radius * scale;
            expect(decorRadius(kind, scale)).toBeCloseTo(radius, 8);
            const positions = model.geometry.getAttribute('position');
            for (const rotation of [0, 90, 180, 270]) {
                const site = { ...junction, kind, rotation, x: 7, z: -11 };
                const ring = junctionFootprint(site);
                const matrix = new Matrix4().makeRotationY(tileYaw(rotation)).setPosition(site.x, 0, site.z);
                let minGap = Infinity;
                for (let i = 0; i < positions.count; i++) {
                    const point = new Vector3().fromBufferAttribute(positions, i).multiplyScalar(scale).applyMatrix4(matrix);
                    minGap = Math.min(minGap, signedDistanceToPolygon(point.x, point.z, [ring]));
                }
                expect(minGap).toBeCloseTo(0, 6);
            }
            for (let i = 0; i < positions.count; i++) {
                expect(Math.hypot(positions.getX(i), positions.getZ(i)) * scale).toBeLessThanOrEqual(radius + 1e-6);
            }
            // Ставим модель на место, которое заняла бы природа на свободном поле.
            const field = { ...open, spots: new Map(), geometry: { ...open.geometry, monastery: undefined } };
            const [unblocked] = placeNature(field, params, models, '0');
            expect(unblocked).toBeDefined();
            const { x, z } = unblocked;
            const tile = { ...field, geometry: { ...field.geometry, junctionProps: [{ ...junction, kind, x, z }] } };
            const seeds = Array.from({ length: 32 }, (_, i) => String(i));
            const sites = seeds.flatMap(i =>
                placeNature(tile, params, models, i));
            expect(sites.length).toBeGreaterThan(0);
            for (const site of sites) {
                expect(Math.hypot(site.x - x, site.z - z)).toBeGreaterThanOrEqual(radius + site.radius);
            }
        }
    });

    it('поворачивает локальные позиции так же, как матрица тайла, на всех четырёх углах', () => {
        const sites = placeNature(bundleFor('tile_FFFF-M'), GEOMETRY_PARAMS, models, 'rotation');
        expect(sites.length).toBeGreaterThan(0);
        for (const rotation of [0, 90, 180, 270]) for (const site of sites) {
            const world = localToWorld(2, -3, rotation, { x: site.x, y: site.z });
            const matrix = new Matrix4().makeRotationY(tileYaw(rotation)).setPosition(2 * TILE_SIZE, 0, -3 * TILE_SIZE);
            const rotated = new Vector3(site.x, 0, site.z).applyMatrix4(matrix);
            expect(world.x).toBeCloseTo(rotated.x, 9);
            expect(world.z).toBeCloseTo(rotated.z, 9);
        }
    });

    it('завершает размещение на полностью городском тайле, при нуле и при слишком большом габарите', () => {
        const params = GEOMETRY_PARAMS;
        const bundle = bundleFor('tile_FFFF-M');
        expect(placeNature(bundleFor('tile_CCCC-S'), params, models, 'city')).toEqual([]);
        expect(placeNature(bundleFor('tile_RRRR'), params, models, 'narrow').every(site => site.category !== 'trees')).toBe(true);
        const zero = { count: [0, 0] as const, scale: [1, 1] as const };
        const empty = { ...params, nature: { ...params.nature, trees: zero, bushes: zero, rocks: zero } };
        expect(placeNature(bundle, empty, models)).toEqual([]);
        const large = { ...empty, nature: { ...empty.nature, trees: { count: [1, 1] as const, scale: [100, 100] as const } } };
        expect(placeNature(bundle, large, models)).toEqual([]);
    });
});
