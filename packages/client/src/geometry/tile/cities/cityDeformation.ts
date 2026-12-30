/** Строит кандидаты городских колец из эталона и проверяет их до обрезки дорог. */
import { logger } from '@/utils/logger';
import type { MultiPolygon, Point, Polygon, Ring } from '@fiefdom/shared/geometry/types';
import { intersectPolygons } from '../../math/booleanOps';
import { pointInRing } from '../../math/pointInPolygon';
import { smootherstep, type CityNoiseSettings } from '../geometryPostProcessor';
import { HALF } from '../generators/sides';
import type { Noise2D } from '../../math/perlin';
import { signedArea } from '../../regions/regionStitch';
import { boundsOverlap, countSelfIntersections, ringBounds, ringsTouch, type Bounds } from '../../math/ringOverlap';

const EPS = 1e-6;
const edgeDistance = ([x, y]: Point): number => HALF - Math.max(Math.abs(x), Math.abs(y));

export type CityAreas = ReadonlyMap<string, MultiPolygon>;
export type CityScale = 1 | 0.5 | 0;
export type CityRejection = 'базовая геометрия' | 'граница тайла' | 'вырожденное кольцо' |
    'самопересечение' | 'вложенность колец' | 'пересечение городов' |
    'вход дороги' | 'пересечение с монастырём' | 'зазор у сада' | 'перекрёсток' | 'обрезка' | 'поля';

export interface CityDiagnostic {
    readonly scale: CityScale;
    readonly maxOffset: number;
    readonly reason?: CityRejection;
    readonly problem?: Point;
}

interface Rejection {
    readonly reason: CityRejection;
    readonly problem?: Point;
}

function checkRing(ring: Ring, base: Ring): Rejection | undefined {
    for (const [i, p] of ring.entries()) {
        const distance = edgeDistance(p);
        const [x, y] = base[i];
        if (!p.every(Number.isFinite) || distance < -EPS ||
            (edgeDistance(base[i]) <= EPS ? p[0] !== x || p[1] !== y : distance <= EPS)) {
            return { reason: 'граница тайла', problem: p };
        }
        const next = ring[(i + 1) % ring.length];
        if (Math.hypot(next[0] - p[0], next[1] - p[1]) <= EPS) return { reason: 'вырожденное кольцо', problem: p };
    }
    const area = signedArea(ring);
    if (ring.length < 3 || Math.abs(area) <= EPS || Math.sign(area) !== Math.sign(signedArea(base))) {
        return { reason: 'вырожденное кольцо' };
    }
    if (countSelfIntersections(ring, true)) return { reason: 'самопересечение' };
}

function checkAreas(areas: CityAreas, base: CityAreas): Rejection | undefined {
    const polygons: { polygon: Polygon; bounds: Bounds }[] = [];
    for (const [id, multi] of areas) for (const [i, polygon] of multi.entries()) {
        const [outer, ...holes] = polygon;
        if (!outer) return { reason: 'вырожденное кольцо' };
        const basePolygon = base.get(id)![i];
        for (const [j, ring] of polygon.entries()) {
            const rejection = checkRing(ring, basePolygon[j]);
            if (rejection) return rejection;
        }
        for (const [j, hole] of holes.entries()) {
            if (!pointInRing(hole[0], outer) || ringsTouch(hole, outer) ||
                holes.slice(0, j).some(other => ringsTouch(hole, other) ||
                    pointInRing(hole[0], other) || pointInRing(other[0], hole))) {
                return { reason: 'вложенность колец', problem: hole[0] };
            }
        }
        const bounds = ringBounds(outer);
        if (polygons.some(other => boundsOverlap(bounds, other.bounds) &&
            intersectPolygons([polygon], [other.polygon], 4).length > 0)) {
            return { reason: 'пересечение городов' };
        }
        polygons.push({ polygon, bounds });
    }
}

/** Нормали и значения поля рассчитываются один раз для всех масштабов. */
export function deformCities(
    base: CityAreas,
    noise: Noise2D | undefined,
    { areaAmplitude, fadeDistance }: CityNoiseSettings,
    checkTile: (areas: CityAreas) => CityRejection | undefined,
): { areas: CityAreas; diagnostic: CityDiagnostic } {
    const invalid = checkAreas(base, base);
    if (invalid) {
        logger.error('geometry', 'city-deformation-error', 'Невалидный эталон');
        return { areas: base, diagnostic: { scale: 0, maxOffset: 0, ...invalid, reason: 'базовая геометрия' } };
    }
    if (!noise || areaAmplitude === 0 || !base.size) return { areas: base, diagnostic: { scale: 0, maxOffset: 0 } };

    let maxOffset = 0;
    const offsets = new Map([...base].map(([id, multi]) => [id, multi.map(polygon => polygon.map(ring => {
        const sign = Math.sign(signedArea(ring));
        return ring.map(([x, y], i): Point => {
            const distance = edgeDistance(ring[i]);
            if (distance <= EPS) return [0, 0];
            const prev = ring[(i + ring.length - 1) % ring.length];
            const next = ring[(i + 1) % ring.length];
            const dx = next[0] - prev[0], dy = next[1] - prev[1];
            const length = Math.hypot(dx, dy);
            if (length <= EPS) return [0, 0];
            const weight = fadeDistance === 0 ? 1 : smootherstep(distance / fadeDistance);
            const offset = sign * noise(x, y) * areaAmplitude * weight / length;
            maxOffset = Math.max(maxOffset, Math.abs(offset) * length);
            return [dy * offset, -dx * offset];
        });
    }))]));
    if (maxOffset === 0) return { areas: base, diagnostic: { scale: 1, maxOffset } };

    let rejected: Rejection | undefined;
    for (const scale of [1, 0.5] as const) {
        const areas: CityAreas = new Map([...base].map(([id, multi]) => [id,
            multi.map((polygon, i) => polygon.map((ring, j) => ring.map((point, k): Point => {
                const [dx, dy] = offsets.get(id)![i][j][k];
                if (dx === 0 && dy === 0) return point;
                return [point[0] + scale * dx, point[1] + scale * dy];
            }))),
        ]));
        const local = checkAreas(areas, base);
        const conflict = local ? undefined : checkTile(areas);
        if (!local && !conflict) return { areas, diagnostic: { scale, maxOffset: maxOffset * scale, ...rejected } };
        rejected ??= local ?? { reason: conflict! };
    }
    return { areas: base, diagnostic: { scale: 0, maxOffset: 0, ...rejected } };
}
