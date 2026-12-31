// 🔍 ПЕРЕКРЫВАЮТСЯ ЛИ ДВА КОЛЬЦА
// Быстрая проверка без булевых операций. «Перекрытие» — общая площадь:
// касание по вершине или по общему ребру перекрытием не считается.
// Нужна, чтобы понять, можно ли обойтись без вычитания одного полигона из другого.
// Для дорожной ленты проверяем также касания несмежных рёбер.
// Общее ребро среза может строго разделять площадь и дорогу. Для отверстий проверяем любое касание.
import type { Point, Ring } from '@fiefdom/shared/geometry/types';
import { pointInRing } from './pointInPolygon';

const orient = (a: Point, b: Point, c: Point): number =>
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

/** Кольца лежат в противоположных полуплоскостях, поэтому общей площади у них нет. */
export function ringsSeparatedByEdge(first: Ring, second: Ring, a: Point, b: Point): boolean {
    if (a[0] === b[0] && a[1] === b[1]) return false;
    const side = first.find(p => orient(a, b, p) !== 0);
    if (!side) return true;
    const sign = Math.sign(orient(a, b, side));
    return first.every(p => sign * orient(a, b, p) >= 0) && second.every(p => sign * orient(a, b, p) <= 0);
}

/** Рёбра пересекаются «по-настоящему»: пересечение внутри обоих рёбер, не в концах и не вдоль */
function crossProperly(a: Point, b: Point, c: Point, d: Point): boolean {
    const o1 = orient(a, b, c);
    const o2 = orient(a, b, d);
    const o3 = orient(c, d, a);
    const o4 = orient(c, d, b);
    return o1 * o2 < 0 && o3 * o4 < 0;
}

function distanceToSegment(p: Point, a: Point, b: Point): number {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const lengthSq = dx * dx + dy * dy;
    const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lengthSq));
    return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** Точка внутри кольца и дальше `margin` от его границы */
function strictlyInside(p: Point, ring: Ring, margin: number): boolean {
    if (!pointInRing(p, ring)) return false;
    for (let i = 0; i < ring.length; i++) {
        if (distanceToSegment(p, ring[i], ring[(i + 1) % ring.length]) <= margin) return false;
    }
    return true;
}

/**
 * Есть ли у колец общая площадь.
 * @param margin Вершина ближе этого расстояния к границе другого кольца считается лежащей на ней
 */
export function ringsOverlap(a: Ring, b: Ring, margin = 1e-6): boolean {
    for (let i = 0; i < a.length; i++) {
        const a1 = a[i];
        const a2 = a[(i + 1) % a.length];
        for (let j = 0; j < b.length; j++) {
            if (crossProperly(a1, a2, b[j], b[(j + 1) % b.length])) return true;
        }
    }
    // Рёбра не пересекаются: перекрытие возможно, только если одно кольцо лежит внутри другого
    return a.some((p) => strictlyInside(p, b, margin)) || b.some((p) => strictlyInside(p, a, margin));
}

// 📦 ОГРАНИЧИВАЮЩИЕ ПРЯМОУГОЛЬНИКИ
export interface Bounds {
    readonly minX: number;
    readonly minY: number;
    readonly maxX: number;
    readonly maxY: number;
}

export function ringBounds(ring: Ring): Bounds {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const [x, y] of ring) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
    }
    return { minX, minY, maxX, maxY };
}

/**
 * Могут ли кольца иметь общую площадь. Ответ «нет» точный: фигуры с непересекающимися
 * прямоугольниками не пересекаются. Ответ «да» — только «возможно».
 */
export function boundsOverlap(a: Bounds, b: Bounds, pad = 1e-6): boolean {
    return a.minX <= b.maxX + pad && b.minX <= a.maxX + pad && a.minY <= b.maxY + pad && b.minY <= a.maxY + pad;
}

function orientWithTolerance(a: Point, b: Point, c: Point): number {
    const v = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    return Math.abs(v) < 1e-9 ? 0 : v;
}

/** Строгое пересечение: касания и общие концы не считаются */
function segmentsCross(a: Point, b: Point, c: Point, d: Point): boolean {
    const o1 = orientWithTolerance(a, b, c);
    const o2 = orientWithTolerance(a, b, d);
    const o3 = orientWithTolerance(c, d, a);
    const o4 = orientWithTolerance(c, d, b);
    return o1 * o2 < 0 && o3 * o4 < 0;
}

/** Проверяет пересечение границ и расстояние между ними в пределах допуска. */
export function ringsTouch(first: Ring, second: Ring, margin = 1e-9): boolean {
    return first.some((a, i) => {
        const b = first[(i + 1) % first.length];
        return second.some((c, j) => {
            const d = second[(j + 1) % second.length];
            return segmentsCross(a, b, c, d) || distanceToSegment(a, c, d) <= margin ||
                distanceToSegment(b, c, d) <= margin || distanceToSegment(c, a, b) <= margin ||
                distanceToSegment(d, a, b) <= margin;
        });
    });
}

/** Число самопересечений замкнутого кольца (O(n²), кольца небольшие) */
export function countSelfIntersections(ring: Ring, includeTouches = false): number {
    return scanSelfIntersections(ring, includeTouches, Infinity);
}

/** Останавливает перебор после первого недопустимого пересечения. */
export function hasSelfIntersections(ring: Ring, includeTouches = false): boolean {
    return scanSelfIntersections(ring, includeTouches, 1) !== 0;
}

function scanSelfIntersections(ring: Ring, includeTouches: boolean, limit: number): number {
    const n = ring.length;
    if (n < 4) return 0;

    let count = 0;
    for (let i = 0; i < n; i++) {
        const a = ring[i];
        const b = ring[(i + 1) % n];
        for (let j = i + 2; j < n; j++) {
            if (i === 0 && j === n - 1) continue; // соседние через замыкание
            const c = ring[j];
            const d = ring[(j + 1) % n];
            if (Math.max(a[0], b[0]) < Math.min(c[0], d[0]) ||
                Math.max(c[0], d[0]) < Math.min(a[0], b[0]) ||
                Math.max(a[1], b[1]) < Math.min(c[1], d[1]) ||
                Math.max(c[1], d[1]) < Math.min(a[1], b[1])) continue;
            if (segmentsCross(a, b, c, d) || (includeTouches && (
                distanceToSegment(a, c, d) <= 1e-9 || distanceToSegment(b, c, d) <= 1e-9 ||
                distanceToSegment(c, a, b) <= 1e-9 || distanceToSegment(d, a, b) <= 1e-9
            ))) {
                count++;
                if (count === limit) return count;
            }
        }
    }
    return count;
}
