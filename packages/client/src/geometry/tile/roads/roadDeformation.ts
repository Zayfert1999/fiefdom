/**
 * Деформация дорожной оси и локальная проверка нормальной ленты.
 * Кандидаты строятся из исходной оси. Полиномиальное окно у закреплённых
 * сечений сохраняет касательные и общий поперечник перекрёстка.
 */
import type { Point, Ring } from '@fiefdom/shared/geometry/types';
import { HALF } from '../generators/sides';
import { createSeededRandom } from '@fiefdom/shared/prng/seedRandom';
import type { Noise2D } from '../../math/perlin';
import type { RoadDeformationSettings } from '../geometryPostProcessor';
import { countSelfIntersections } from '../../math/ringOverlap';
import { buildLineRibbon, computeLineNormals, type sampleRoad, type TessellatedLine } from '../tessellate';

const SCALES = [1, 0.5, 0] as const;
const EPS = 1e-6;

export type RoadRejection = 'касательная' | 'кривизна' | 'ширина' | 'граница тайла' | 'самопересечение'
    | 'сечение' | 'перекрёсток' | 'пересечение дорог' | 'пересечение с городом' | 'пересечение с монастырём' | 'препятствие'
    | 'обрезка' | 'поля' | 'базовая геометрия';

export interface RoadDiagnostic {
    readonly base: TessellatedLine;
    readonly lockIndices: readonly [number, number];
    readonly type: 'прямая' | 'поворот' | 'тупик' | 'город' | 'монастырь' | 'перекрёсток';
    readonly scale: number;
    readonly maxOffset: number;
    readonly deformationScale?: number;
    readonly candidates?: number;
    readonly reason?: RoadRejection;
    readonly problem?: Point;
}

export const roadRing = ({ left, right }: TessellatedLine): Ring => [...left, ...[...right].reverse()];
const distance = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const cross = (a: Point, b: Point, c: Point) =>
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

export function roadCurvature(a: Point, b: Point, c: Point): number {
    const ab = distance(a, b);
    const bc = distance(b, c);
    const ac = distance(a, c);
    if (Math.min(ab, bc, ac) <= EPS) return Infinity;
    return 2 * Math.abs(cross(a, b, c)) / (ab * bc * ac);
}

type Rejection = { reason: RoadRejection; problem?: Point };

/** Проверяет фактические сечения, включая сужение у входа в монастырь. */
export function checkRoadRibbon(
    line: TessellatedLine,
    base = line,
    [start, end]: RoadDiagnostic['lockIndices'] = [0, line.center.length - 1],
    curbWidth = 0,
): Rejection | undefined {
    const { center, left, right } = line;
    const last = center.length - 1;
    if (last < 1 || left.length !== center.length || right.length !== center.length) return { reason: 'базовая геометрия' };
    const rings = [center, left, right];
    const originals = [base.center, base.left, base.right];
    for (let i = 0; i <= last; i++) {
        const point = center[i];
        const section = [point, left[i], right[i]];
        if (section.some(p => p.some(v => !Number.isFinite(v) || Math.abs(v) > HALF + EPS))
            || rings.some((ring, side) => ring[i].some((v, axis) =>
                Math.abs(v) >= HALF - EPS && Math.abs(originals[side][i][axis] - v) > EPS,
            ))) return { reason: 'граница тайла', problem: point };
        const hw = distance(left[i], right[i]) / 2;
        if (hw <= EPS) return { reason: 'ширина', problem: point };
        if ((i <= start || i >= end) && section.some((p, side) => distance(p, originals[side][i]) > EPS)) {
            return { reason: 'касательная', problem: point };
        }
        // При κ·h ≈ 1 внутренняя кромка схлопывается. Запас отделяет
        // регулярную ленту от численно неустойчивого предельного случая.
        if (i > 0 && i < last && roadCurvature(center[i - 1], point, center[i + 1]) * (hw + curbWidth) >= 1 - EPS) {
            return { reason: 'кривизна', problem: point };
        }
        if (i > 0) {
            if (rings.some(ring => distance(ring[i - 1], ring[i]) <= EPS)) return { reason: 'сечение', problem: point };
            // Оба треугольника между соседними сечениями должны иметь
            // положительную знаковую площадь в плоскости тайла.
            if (cross(left[i - 1], right[i - 1], left[i]) <= EPS
                || cross(right[i - 1], right[i], left[i]) <= EPS) return { reason: 'сечение', problem: point };
        }
    }
    if (countSelfIntersections(roadRing(line), true)) return { reason: 'самопересечение' };
    return undefined;
}

/** Индексы закрепления включают первую и последнюю хорды для точной касательной в портах. */
export function roadLocks({ arc, lock }: ReturnType<typeof sampleRoad>): RoadDiagnostic['lockIndices'] {
    const last = arc.length - 1;
    const start = arc.findIndex(s => s > lock + EPS) - 1;
    const end = arc.findIndex(s => s >= arc[last] - lock - EPS);
    return [Math.max(1, start), Math.min(last - 1, end)];
}

function envelope(t: number): number {
    return 16 * t ** 2 * (1 - t) ** 2;
}

/** Расстояние вдоль нормали до ближайшего ребра или границы тайла. */
function clearance([x, y]: Point, [nx, ny]: Point, obstacles: readonly Ring[], limit: number): number {
    let nearest = Math.min(limit, nx ? (Math.sign(nx) * HALF - x) / nx : Infinity,
        ny ? (Math.sign(ny) * HALF - y) / ny : Infinity);
    for (const ring of obstacles) {
        for (const [i, [ax, ay]] of ring.entries()) {
            const [bx, by] = ring[(i + 1) % ring.length];
            const dx = bx - ax;
            const dy = by - ay;
            const det = nx * dy - ny * dx;
            if (Math.abs(det) <= EPS) continue;
            const side = ((ax - x) * ny - (ay - y) * nx) / det;
            const travel = ((ax - x) * dy - (ay - y) * dx) / det;
            if (side >= 0 && side <= 1 && travel >= 0 && travel < nearest) nearest = travel;
        }
    }
    return nearest;
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export function deformRoad(
    { center, arc }: ReturnType<typeof sampleRoad>,
    base: TessellatedLine,
    [start, end]: RoadDiagnostic['lockIndices'],
    settings: RoadDeformationSettings,
    seed: string,
    sampler: Noise2D | undefined,
    obstacles: readonly Ring[],
    curbWidth: number,
    finish: (line: TessellatedLine) => TessellatedLine,
    validate: (line: TessellatedLine) => Rejection | undefined,
): { line: TessellatedLine; scale: number; deformationScale: number; candidates: number; rejection?: Rejection } {
    const length = arc[end] - arc[start];
    const original = { line: base, scale: 0, deformationScale: 0, candidates: 0 };
    if (end <= start + 1 || length <= EPS || (!settings.deformationAmplitude && !settings.noiseAmplitude)) return original;

    const normal = computeLineNormals(center);
    const width = base.halfWidth + curbWidth;
    // Ограничиваем начальную амплитуду из масштаба второй производной окна.
    // На поворотах окончательный предел определяет фактическая кривизна ленты.
    const amplitude = Math.min(settings.deformationAmplitude, length ** 2 / (48 * width));
    const random = createSeededRandom(seed);
    const sign = random() < 0.5 ? -1 : 1;
    const variation = 0.55 + random() * 0.35;
    const freeA = sign * amplitude * variation;
    const freeB = (random() - 0.5) * amplitude * 0.8;
    const tAt = (i: number) => (arc[i] - arc[start]) / length;
    let aa = 0, ab = 0, bb = 0, ay = 0, by = 0;
    for (const t of [0.2, 0.35, 0.5, 0.65, 0.8]) {
        const travel = arc[start] + length * t;
        let i = start + 1;
        while (arc[i] < travel) i++;
        const fraction = (travel - arc[i - 1]) / (arc[i] - arc[i - 1]);
        const point: Point = movePoint(center[i - 1], center[i], fraction);
        const [nx, ny] = movePoint(normal[i - 1], normal[i], fraction);
        const norm = Math.hypot(nx, ny);
        const dir: Point = norm ? [nx / norm, ny / norm] : normal[i];
        const sight = width * 4 + amplitude;
        const plus = Math.max(0, clearance(point, dir, obstacles, sight) - width);
        const minus = Math.max(0, clearance(point, [-dir[0], -dir[1]], obstacles, sight) - width);
        const f0 = envelope(t);
        const f1 = f0 * (2 * t - 1);
        const bias = clamp((plus - minus) / Math.max(width, EPS), -1, 1);
        const preferred = Math.abs(bias) > EPS
            ? f0 * amplitude * bias * (0.6 + 0.4 * variation)
            : f0 * freeA + f1 * freeB;
        const target = clamp(preferred, -minus, plus);
        aa += f0 * f0;
        ab += f0 * f1;
        bb += f1 * f1;
        ay += f0 * target;
        by += f1 * target;
    }
    const det = aa * bb - ab * ab;
    let a = (ay * bb - by * ab) / det;
    let b = (aa * by - ab * ay) / det;
    const peak = Math.abs(a) + Math.abs(b) * 0.3;
    if (peak > amplitude) {
        a *= amplitude / peak;
        b *= amplitude / peak;
    }

    const window = center.map((_, i) => i <= start || i >= end ? 0 : envelope(tAt(i)));
    let shape = window.map((weight, i) => weight * (a + b * (2 * tAt(i) - 1)));
    let candidates = 0;
    let rejection: Rejection | undefined;
    function attempt(offsets: readonly number[]) {
        candidates++;
        const moved: Ring = center.map(([x, y], i) => offsets[i] === 0 ? center[i] :
            [x + normal[i][0] * offsets[i], y + normal[i][1] * offsets[i]]);
        const ribbon = finish(buildLineRibbon(moved, base.halfWidth));
        // На закреплённых сечениях используем исходную нормаль, сохраняя стыки в точности.
        const pinned = (points: Ring, fixed: Ring) => points.map((point, i) => window[i] ? point : fixed[i]);
        const line = { ...ribbon, left: pinned(ribbon.left, base.left), right: pinned(ribbon.right, base.right) };
        const failure = checkRoadRibbon(line, base, [start, end], curbWidth) ?? validate(line);
        if (!failure) return line;
        rejection = failure;
        return undefined;
    }

    let deformationScale = 0;
    let main = base;
    for (const scale of SCALES) {
        if (!scale || !shape.some(offset => Math.abs(offset) > EPS)) break;
        const candidate = attempt(shape.map(offset => offset * scale));
        if (candidate) {
            main = candidate;
            deformationScale = scale;
            break;
        }
    }
    if (!deformationScale && Math.abs(b) > EPS && Math.abs(a) > EPS) {
        const symmetric = window.map(weight => a * weight);
        const candidate = attempt(symmetric.map(offset => offset * 0.5));
        if (candidate) {
            main = candidate;
            shape = symmetric;
            deformationScale = 0.5;
        }
    }
    if (!sampler || !settings.noiseAmplitude || (amplitude && !deformationScale)) {
        return { line: main, scale: 0, deformationScale, candidates, rejection };
    }

    const noise = center.map(([x, y], i) => window[i] * settings.noiseAmplitude * sampler(x, y));
    // Перлин не меняет сторону основного изгиба в его доминирующем сечении.
    const dominant = shape.reduce((peakIndex, offset, i) => Math.abs(offset) > Math.abs(shape[peakIndex]) ? i : peakIndex, start);
    const primary = deformationScale * shape[dominant];
    for (const scale of SCALES) {
        if (!scale) break;
        if (primary && primary * (primary + scale * noise[dominant]) <= 0) continue;
        const candidate = attempt(shape.map((offset, i) => offset * deformationScale + noise[i] * scale));
        if (candidate) return { line: candidate, scale, deformationScale, candidates, rejection };
    }
    return { line: main, scale: 0, deformationScale, candidates, rejection };
}

function movePoint(a: Point, b: Point, t: number): Point {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}
