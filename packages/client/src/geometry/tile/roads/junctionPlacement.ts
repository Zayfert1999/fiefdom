/** Выбирает декорацию для принятой площади по игровым дорогам и зерну экземпляра. */
import geometryConfig from '../../config/geometryConfig';
import type { TileFeature } from '@fiefdom/shared/game/types';
import { createSeededRandom } from '@fiefdom/shared/prng/seedRandom';
import { ALL_SIDES, centerSides, mod4, type Side } from '../generators/sides';
import type { Junction } from './plaza';

export const DEFAULT_JUNCTION_PROPS = geometryConfig.junctionProps;
export type JunctionProps = typeof DEFAULT_JUNCTION_PROPS;
const wells = ['well_open', 'well_bucket', 'well_roof'] as const;
export type JunctionKind = typeof wells[number] | 'signpost';

export interface JunctionPlacement {
    kind: JunctionKind;
    id: string;
    x: number;
    z: number;
    rotation: number;
    /** Диаметр общего основания колодцев или полный размах указателя. */
    size: number;
}

export function junctionPlacement(junction: Junction, features: readonly TileFeature[], seed: string,
    width: number, params: JunctionProps): JunctionPlacement | undefined {
    const ids = [...new Set(junction.cuts.map(cut => cut.roadId))].sort();
    if (!params.enabled || (ids.length !== 3 && ids.length !== 4)) return;
    const sides = new Set<Side>();
    for (const id of ids) {
        const road = features.find(f => f.id === id);
        if (road?.type !== 'road') return;
        const ports = centerSides(road);
        if (ports.length !== 1 || sides.has(ports[0])) return;
        sides.add(ports[0]);
    }
    const key = JSON.stringify(ids);
    const [x, z] = junction.center;
    const base = { id: 'junction:' + key, x, z };
    const missing = ALL_SIDES.find(side => !sides.has(side));
    // У исходного указателя отсутствует южная стрелка. Поворот самого
    // тайла будет применён к готовому экземпляру вместе с дорогами.
    if (missing !== undefined) return { ...base, kind: 'signpost', rotation: mod4(missing - 2) * 90, size: width * params.signpostSizeRatio };
    const random = createSeededRandom(seed + '::junction::' + key);
    return { ...base, kind: wells[Math.floor(random() * wells.length)], rotation: 0, size: width * params.wellSizeRatio };
}
