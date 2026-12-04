/**
 * Деформация дорожной оси и локальная проверка нормальной ленты.
 * Кандидаты строятся из исходной оси. Фиксированное затухание шума у закреплённых
 * сечений смягчает короткие участки и оставляет середину длинных открытой шуму.
 */
import type { Point, Ring } from '@fiefdom/shared/core/geometry.types';
import { HALF } from './generators/sides';
import type { NoiseSampler, NoiseSettings } from './geometryPostProcessor';
import { countSelfIntersections } from './ringOverlap';
import { buildLineRibbon, computeLineNormals, type sampleRoad, type TessellatedLine } from './tessellate';

const SCALES = [1, 0.5, 0] as const;
const EPS = 1e-6;

export type RoadRejection = 'касательная' | 'кривизна' | 'ширина' | 'граница тайла' | 'самопересечение'
    | 'сечение' | 'перекрёсток' | 'пересечение дорог' | 'пересечение с городом' | 'пересечение с монастырём'
    | 'обрезка' | 'поля' | 'базовая геометрия';

export interface RoadDiagnostic {
    readonly base: TessellatedLine;
    readonly lockIndices: readonly [number, number];
    readonly type: 'прямая' | 'поворот' | 'тупик' | 'город' | 'монастырь' | 'перекрёсток';
    readonly scale: number;
    readonly maxOffset: number;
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
        if (i > 0 && i < last && roadCurvature(center[i - 1], point, center[i + 1]) * hw >= 1 - EPS) {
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

function smootherstep(t: number): number {
    const x = Math.max(0, Math.min(1, t));
    return x * x * x * (x * (x * 6 - 15) + 10);
}

export function deformRoad(
    samples: ReturnType<typeof sampleRoad>,
    base: TessellatedLine,
    lockIndices: RoadDiagnostic['lockIndices'],
    sampler: NoiseSampler,
    { lineAmplitude, widthVariation, fadeDistance }: NoiseSettings,
    finish: (line: TessellatedLine) => TessellatedLine,
): { line: TessellatedLine; scale: number; rejection?: Rejection } {
    const { center, arc } = samples;
    const [start, end] = lockIndices;
    if (end <= start + 1 || arc[end] - arc[start] <= EPS || (!lineAmplitude && !widthVariation)) {
        return { line: base, scale: 0 };
    }

    const normals = computeLineNormals(center);
    // У каждой границы своя зона затухания в юнитах тайла. Если зоны
    // перекрываются, их произведение уменьшает смещение и вариацию ширины.
    const weights = arc.map(s => smootherstep((s - arc[start]) / fadeDistance)
        * smootherstep((arc[end] - s) / fadeDistance));
    const offsets = center.map(([x, y], i) => weights[i] * lineAmplitude * sampler.line(x, y));
    const widths = center.map(([x, y], i) => weights[i] * widthVariation * sampler.width(x, y));

    let rejection: Rejection | undefined;
    for (const scale of SCALES) {
        if (scale === 0) break;
        const moved: Ring = center.map(([x, y], i) =>
            offsets[i] === 0 ? center[i] : [x + normals[i][0] * offsets[i] * scale, y + normals[i][1] * offsets[i] * scale]);
        const ribbon = finish(buildLineRibbon(moved, base.halfWidth, widths.map(w => base.halfWidth + scale * w)));
        // На границе закрепления производная огибающей равна нулю.
        // Центральная разность через первую смещённую точку этого не учитывает,
        // поэтому закреплённые сечения берём непосредственно из базовой ленты.
        const pinned = (points: Ring, original: Ring) => points.map((p, i) => weights[i] ? p : original[i]);
        const line = { ...ribbon, left: pinned(ribbon.left, base.left), right: pinned(ribbon.right, base.right) };
        const failure = checkRoadRibbon(line, base, lockIndices);
        if (!failure) return { line, scale, rejection };
        rejection = failure;
    }
    return { line: base, scale: 0, rejection };
}
