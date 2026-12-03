/**
 * Плавная деформация дорожной оси и проверка ленты перед сборкой тайла.
 * Каждая попытка строится заново из одной эталонной оси и одного поля Перлина.
 * Частота оси и затухание сквозной прямой настраиваются независимо.
 */
import type { Point, Ring } from '@fiefdom/shared/core/geometry.types';
import { HALF } from './generators/sides';
import { countSelfIntersections } from './ringOverlap';
import { buildLineRibbon, computeLineNormals, type sampleRoad, type TessellatedLine } from './tessellate';
import { fadeShape, type NoiseSampler, type NoiseSettings } from './geometryPostProcessor';

export const DEFORMATION_SCALES = [1, 0.75, 0.5, 0.25, 0] as const;
const EPS = 1e-6;

export type RoadRejection = 'касательная' | 'кривизна' | 'ширина' | 'граница тайла' | 'самопересечение'
    | 'перекрёсток' | 'пересечение дорог' | 'пересечение с городом' | 'пересечение с монастырём'
    | 'обрезка' | 'поля' | 'базовая геометрия';

export interface RoadDiagnostic {
    readonly base: TessellatedLine;
    readonly lockIndices: readonly [number, number];
    readonly scale: number;
    readonly reason?: RoadRejection;
    readonly problem?: Point;
}

export const roadRing = ({ left, right }: TessellatedLine): Ring => [...left, ...[...right].reverse()];
const distance = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1]);

export function roadCurvature(a: Point, b: Point, c: Point): number {
    const ab = distance(a, b);
    const bc = distance(b, c);
    const ac = distance(a, c);
    if (Math.min(ab, bc, ac) <= EPS) return Infinity;
    const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    return 2 * Math.abs(cross) / (ab * bc * ac);
}

type Rejection = { reason: RoadRejection; problem?: Point };
type Attempt = { line: TessellatedLine } | Rejection;

/** Проверяется итоговая ширина, в том числе у суженного входа монастыря. */
export function checkRoadRibbon(
    line: TessellatedLine,
    reference: TessellatedLine,
    minTurnRadius = 0,
    normalSections = true,
): Rejection | undefined {
    const { center, left, right, halfWidth } = line;
    const last = center.length - 1;
    if (last < 1 || left.length !== center.length || right.length !== center.length) return { reason: 'базовая геометрия' };
    const base = reference.center;
    const rings = [center, left, right];
    const originals = [base, reference.left, reference.right];
    if ([0, last].some(i => rings.some((ring, side) => distance(ring[i], originals[side][i]) > EPS))) {
        return { reason: 'касательная' };
    }
    const baseCurvatures = base.slice(1, -1).map((b, i) => roadCurvature(base[i], b, base[i + 2]));
    for (let i = 0; i <= last; i++) {
        const point = center[i];
        const hw = distance(left[i], right[i]) / 2;
        if (!Number.isFinite(hw) || hw < Math.min(0.5, distance(reference.left[i], reference.right[i]) / 2) - EPS
            || hw > halfWidth * 1.5 + EPS) return { reason: 'ширина', problem: point };
        if ([point, left[i], right[i]].some(p => p.some(v => !Number.isFinite(v) || Math.abs(v) > HALF + EPS))) {
            return { reason: 'граница тайла', problem: point };
        }
        if (rings.some((ring, side) => ring[i].some((v, axis) =>
            Math.abs(v) >= HALF - EPS && Math.abs(originals[side][i][axis] - v) > EPS,
        ))) return { reason: 'граница тайла', problem: point };
        if (i > 0) {
            const prev = center[i - 1];
            const basePoint = base[i];
            const basePrev = base[i - 1];
            // Сегмент обязан двигаться вперёд вдоль базовой оси. Иначе
            // нормаль может перевернуться даже у простого внешнего контура.
            if ((point[0] - prev[0]) * (basePoint[0] - basePrev[0]) + (point[1] - prev[1]) * (basePoint[1] - basePrev[1]) <= 0
                || Math.min(distance(point, prev), distance(left[i], left[i - 1]), distance(right[i], right[i - 1])) <= EPS) {
                return { reason: 'касательная', problem: point };
            }
        }
        if (normalSections && i > 0 && i < last) {
            const k = roadCurvature(center[i - 1], point, center[i + 1]);
            // Максимум по соседним тройкам допускает небольшой сдвиг вдоль
            // исходного поворота, сохраняя его предельную кривизну.
            const baseK = Math.max(baseCurvatures[i - 2] ?? 0, baseCurvatures[i - 1], baseCurvatures[i] ?? 0);
            const target = Math.min(0.4 / hw, minTurnRadius > 0 ? 1 / minTurnRadius : Infinity);
            if (k * hw >= 1 || k > Math.max(baseK, target) + EPS) return { reason: 'кривизна', problem: point };
        }
    }
    if (countSelfIntersections(roadRing(line), true)) return { reason: 'самопересечение' };
    return undefined;
}

export function prepareRoadDeformation(
    samples: ReturnType<typeof sampleRoad>,
    base: TessellatedLine,
    sampler: NoiseSampler,
    settings: NoiseSettings,
    multiplier: number,
    isStraightThrough: boolean,
    finish: (line: TessellatedLine) => TessellatedLine,
) {
    const { center, arc, lock } = samples;
    const last = center.length - 1;
    const total = arc[last];
    const startLock = Math.max(lock, arc[1] ?? total);
    const endLock = Math.max(lock, total - (arc[last - 1] ?? 0));
    const free = total - startLock - endLock;
    // У сквозной прямой растягиваем волну Перлина и зону её затухания.
    // Смещение набирается вдоль большей части тайла, поэтому проверка
    // кривизны у портов реже ослабляет изгиб целиком. Изогнутые и короткие
    // оси сохраняют локальный профиль, чтобы не деформировать сам поворот.
    const frequencyMultiplier = isStraightThrough ? settings.straightFrequencyMultiplier : 1;
    const fadeMultiplier = isStraightThrough ? settings.straightFadeMultiplier : 1;
    const fade = Math.min(settings.edgeFadeDistance * fadeMultiplier, free * (isStraightThrough ? 0.5 : 0.3));
    const normals = computeLineNormals(center);
    // У короткой оси производные затухания сильнее: масштабирующий множитель
    // оставляет короткому подходу запас кривизны до проверки кандидата.
    const amplitude = settings.lineAmplitude * multiplier * Math.min(1, Math.max(0, free) / 36);
    const widthVariation = Math.min(settings.widthVariation, base.halfWidth / 2);
    const weightAt = (d: number) => d <= EPS ? 0 : fade <= EPS ? 1 : fadeShape(d / fade, settings.edgeFadeCurve);
    const weights = arc.map(s => free >= 3 ? weightAt(s - startLock) * weightAt(total - s - endLock) : 0);
    const start = weights.findIndex(w => w > 0) - 1;
    const end = last - [...weights].reverse().findIndex(w => w > 0) + 1;
    const lockIndices: RoadDiagnostic['lockIndices'] = start < 0 ? [last, last] : [start, end];
    const active = (amplitude > 0 || widthVariation > 0) && start >= 0;
    const offsets = active && amplitude > 0
        ? center.map(([x, y], i) => amplitude * weights[i] * sampler.line(x * frequencyMultiplier, y * frequencyMultiplier))
        : center.map(() => 0);
    const variation = active && widthVariation > 0
        ? center.map(([x, y], i) => widthVariation * weights[i] * Math.max(-1, Math.min(1, sampler.width(x, y))))
        : center.map(() => 0);

    const attempt = (scale: number): Attempt => {
        if (scale === 0 || !active) return { line: base };
        const moved: Ring = center.map(([x, y], i) =>
            offsets[i] === 0 ? center[i] : [x + normals[i][0] * offsets[i] * scale, y + normals[i][1] * offsets[i] * scale]);
        const widths = variation.map(v => base.halfWidth + scale * v);
        const line = finish(buildLineRibbon(moved, base.halfWidth, widths));
        const limit = HALF - settings.clampMargin;
        // Флаг управляет только дополнительным отступом. Проверку самого
        // квадрата выполняет checkRoadRibbon при любом значении флага.
        if (settings.clampToTile && settings.clampMargin > 0 &&
            [line.center, line.left, line.right].some((ring, side) => {
                const original = [base.center, base.left, base.right][side];
                return ring.some((p, i) => p.some((v, axis) => Math.abs(v) > Math.max(limit, Math.abs(original[i][axis])) + EPS));
            })) return { reason: 'граница тайла' };
        return checkRoadRibbon(line, base, settings.minTurnRadius) ?? { line };
    };

    return { attempt, active, lockIndices };
}
