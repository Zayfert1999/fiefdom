/** Геометрические проверки полос улиц и пятен застройки в локальной плоскости города. */
import type { Point, Polygon } from '@fiefdom/shared/geometry/types';
import { pointInPolygon } from '../../math/pointInPolygon';

export type Segment = readonly [Point, Point];
export const dist = (a: Point, b: Point): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const clamp = (x: number, min: number, max: number): number => Math.min(max, Math.max(min, x));
export const lerp = (a: Point, b: Point, t: number): Point =>
    [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/** Площади отверстий вычитаются независимо от направления обхода колец. */
export function polygonCentroid(polygon: Polygon): Point | undefined {
    let area = 0, x = 0, z = 0;
    for (const [index, ring] of polygon.entries()) {
        let weight = 0, cx = 0, cz = 0;
        ring.forEach(([ax, az], i) => {
            const [bx, bz] = ring[(i + 1) % ring.length];
            const cross = ax * bz - bx * az;
            weight += cross;
            cx += (ax + bx) * cross;
            cz += (az + bz) * cross;
        });
        const sign = Math.sign(weight) * (index ? -1 : 1);
        area += weight * sign;
        x += cx * sign;
        z += cz * sign;
    }
    if (area > 1e-8) return [x / (3 * area), z / (3 * area)];
}

export function projection(a: Point, b: Point, p: Point): number {
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const squared = dx * dx + dz * dz;
    return squared > 0 ? clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / squared, 0, 1) : 0;
}

export function pointGap(a: Point, b: Point, p: Point): number {
    return Math.sqrt(pointGapSquared(a, b, p));
}

function pointGapSquared(a: Point, b: Point, p: Point): number {
    const t = projection(a, b, p);
    const dx = p[0] - a[0] - (b[0] - a[0]) * t;
    const dz = p[1] - a[1] - (b[1] - a[1]) * t;
    return dx * dx + dz * dz;
}

/** Параметры пересечения двух непараллельных отрезков, включая концы. */
export function segmentHit(a: Point, b: Point, c: Point, d: Point): readonly [number, number] | undefined {
    const rx = b[0] - a[0], rz = b[1] - a[1];
    const sx = d[0] - c[0], sz = d[1] - c[1];
    const determinant = rx * sz - rz * sx;
    if (Math.abs(determinant) < 1e-10) return;
    const cx = c[0] - a[0], cz = c[1] - a[1];
    const t = (cx * sz - cz * sx) / determinant;
    const u = (cx * rz - cz * rx) / determinant;
    if (t >= -1e-8 && t <= 1 + 1e-8 && u >= -1e-8 && u <= 1 + 1e-8) return [clamp(t, 0, 1), clamp(u, 0, 1)];
}

export function segmentsNear(a: Point, b: Point, c: Point, d: Point, gap: number): boolean {
    if (Math.max(a[0], b[0]) + gap < Math.min(c[0], d[0]) || Math.max(c[0], d[0]) + gap < Math.min(a[0], b[0]) ||
        Math.max(a[1], b[1]) + gap < Math.min(c[1], d[1]) || Math.max(c[1], d[1]) + gap < Math.min(a[1], b[1])) return false;
    return !!segmentHit(a, b, c, d) || Math.min(
        pointGapSquared(a, b, c), pointGapSquared(a, b, d), pointGapSquared(c, d, a), pointGapSquared(c, d, b),
    ) <= gap * gap;
}

export function polygonEdges(polygon: Polygon): Segment[] {
    return polygon.flatMap(ring => ring.map((point, index): Segment => [point, ring[(index + 1) % ring.length]]));
}

/** Капсула целиком внутри области: один конец внутри, ни одно ребро не входит в радиус полосы. */
export function insideStrip(polygon: Polygon, edges: readonly Segment[], a: Point, b: Point, radius: number): boolean {
    return pointInPolygon(a, polygon) && !edges.some(([c, d]) => segmentsNear(a, b, c, d, radius));
}
