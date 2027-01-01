/** Проверяет ориентацию указателя и независимый выбор колодца по срезам принятых дорог. */
import { expect, it } from 'vitest';
import { getTileDefinition } from '@fiefdom/shared/content/tileData';
import { GEOMETRY_PARAMS } from '../../config/loadedGeometryParams';
import { generateTileGeometry } from '../generateTileGeometry';
import { ALL_SIDES } from '../generators/sides';
import { decorBounds, junctionFootprint } from '../decorBounds';
import { subtractPolygons } from '../../math/booleanOps';
import { junctionPlacement } from './junctionPlacement';

const tile = getTileDefinition('tile_RRRR')!;
const { features, result } = generateTileGeometry({ ...tile, geometrySeed: tile.id }, GEOMETRY_PARAMS);
const junction = result.decorations.junctions[0];
const placement = (cuts: typeof junction.cuts, seed = 'instance') =>
    junctionPlacement({ ...junction, cuts }, features, seed, GEOMETRY_PARAMS.decor);

it('ориентирует три стрелки по отсутствующей стороне во всех четырёх поворотах', () => {
    for (const missing of ALL_SIDES) {
        const road = features.find(f => f.type === 'road' && f.ports.includes(missing * 3 + 1))!;
        const site = placement(junction.cuts.filter(c => c.roadId !== road.id))!;
        expect(site).toMatchObject({ kind: 'signpost', rotation: ((missing + 2) % 4) * 90 });
        expect(site.worldScale * (decorBounds.signpost.max[0] - decorBounds.signpost.min[0])).toBeCloseTo(9);
    }
});

it('проверяет полный габарит колодца на принятом контуре перекрёстка', () => {
    const variants = new Set<string>();
    for (let seed = 0; seed < 32; seed++) {
        const tileInput = { ...tile, geometrySeed: String(seed) };
        const { result } = generateTileGeometry(tileInput, GEOMETRY_PARAMS);
        const site = result.junctionProps?.[0];
        if (!site) throw new Error('Нет колодца на штатном перекрёстке');
        variants.add(site.kind);
        expect(subtractPolygons([[junctionFootprint(site)]], [[result.decorations.junctionRings[0]]])).toEqual([]);

        const oversized = { ...GEOMETRY_PARAMS, decor: { ...GEOMETRY_PARAMS.decor, wellDiameter: 0.3 } };
        expect(generateTileGeometry(tileInput, oversized).result.junctionProps).toBeUndefined();
    }
    expect(variants.size).toBe(3);
});
it('воспроизводит вариант независимо от порядка срезов и выбирает все три колодца', () => {
    const variants = new Set<string>();
    for (let i = 0; i < 64; i++) {
        const site = placement(junction.cuts, String(i))!;
        expect(placement([...junction.cuts].reverse(), String(i))).toEqual(site);
        variants.add(site.kind);
    }
    expect([...variants].sort()).toEqual(['well_bucket', 'well_open', 'well_roof']);
});
