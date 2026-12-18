/** Проверяет ориентацию указателя и независимый выбор колодца по срезам принятых дорог. */
import { expect, it } from 'vitest';
import { getTileDefinition } from '@fiefdom/shared/content/tileData';
import { GEOMETRY_PARAMS } from '../../config/loadedGeometryParams';
import { generateTileGeometry } from '../generateTileGeometry';
import { ALL_SIDES } from '../generators/sides';
import { junctionPlacement } from './junctionPlacement';

const tile = getTileDefinition('tile_RRRR')!;
const { features, result } = generateTileGeometry({ ...tile, geometrySeed: tile.id }, GEOMETRY_PARAMS);
const junction = result.decorations.junctions[0];
const placement = (cuts: typeof junction.cuts, seed = 'instance') =>
    junctionPlacement({ ...junction, cuts }, features, seed, 10, GEOMETRY_PARAMS.junctionProps);

it('ориентирует три стрелки по отсутствующей стороне во всех четырёх поворотах', () => {
    for (const missing of ALL_SIDES) {
        const road = features.find(f => f.type === 'road' && f.ports.includes(missing * 3 + 1))!;
        expect(placement(junction.cuts.filter(c => c.roadId !== road.id))).toMatchObject({
            kind: 'signpost', rotation: ((missing + 2) % 4) * 90, size: 9,
        });
    }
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
