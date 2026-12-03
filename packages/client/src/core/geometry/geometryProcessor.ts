// packages/client/src/core/geometry/geometryProcessor.ts
// ============================================
// 🏭 ГЕОМЕТРИЧЕСКИЙ ПРОЦЕССОР ТАЙЛОВ
// ============================================
// Выбирает профиль шума оси по портам и проверяет допустимые контакты
// лент до обрезки поверхностей и привязки полей к игровым фичам.
// ============================================
import type { TileFeature } from '@fiefdom/shared/core/types';
import type { Ring, Polygon, MultiPolygon } from '@fiefdom/shared/core/geometry.types';
import {
    tessellateArea,
    sampleRoad,
    buildLineRibbon,
    ROAD_SAMPLE_SPACING,
    type TessellatedLine,
    type TessellationParams,
} from './tessellate';
import { intersectPolygons, polygonWithinOffset, subtractPolygons } from './booleanOps';
import { ringsOverlap, ringBounds, boundsOverlap, ringsSeparatedByEdge } from './ringOverlap';
import { generateJunctions, type PlazaParams } from './generators/plaza';
import { computeFieldPolygons, assignFieldFeaturesDetailed } from './generators/field';
import { modelFootprint, modelRadius, monasteryRoad, monasteryRoadInset, monasteryTurn } from './monasteryPlacement';
import { buildContext, centerSides, mod4, rotatePoint, type Side } from './generators/sides';
import { resolveShapeParams, type MonasteryShapeParams, type RoadShapeParams } from './generators/shapeParams';
import { applyAreaNoise, createSampler, resolveNoiseSettings, type NoiseOptions } from './geometryPostProcessor';
import {
    checkRoadRibbon,
    DEFORMATION_SCALES,
    prepareRoadDeformation,
    roadRing,
    type RoadDiagnostic,
    type RoadRejection,
} from './roadDeformation';
// 🌟 Типы из нового файла
import type {
    TessellationResult,
    DecorationResult,
    ClippingResult,
    FieldComputationResult,
    AssignmentResult,
    TileGeometryResult,
    ModelMetadata,
    PlazaRoadCut,
} from './types';

/** Порог дробления прямых, который ничего не дробит (юниты) */
const NO_SUBDIVIDE = 1e9;
const CONTACT_PRECISION = 4;
type TileSurface = Pick<TileGeometryResult, 'tessellation' | 'decorations' | 'monastery'>;
type RoadConflict = { ids: string[]; reason: RoadRejection };

// Реэкспортируем типы для совместимости
export type {
    TessellationResult,
    DecorationResult,
    ClippingResult,
    FieldComputationResult,
    AssignmentResult,
    TileGeometryResult,
};

/** Опции процессора */
export interface ProcessOptions {
    /** Seed для шума Перлина. Если не указан — шум не применяется */
    readonly noiseSeed?: string;
    /** Параметры шума (амплитуды, частоты, октавы, края тайла, сглаживание...) */
    readonly noise?: Partial<Omit<NoiseOptions, 'seed'>>;
    /** Параметры тесселяции (плотность, min/max точек...) */
    readonly tessellation?: Partial<TessellationParams>;
    /** Параметры площадей на перекрёстках (глубина, радиус скругления...) */
    readonly plaza?: Partial<PlazaParams>;
    readonly roadShape?: Partial<RoadShapeParams>;
    readonly monasteryShape?: Partial<MonasteryShapeParams>;
    readonly monasteryModel?: ModelMetadata;
    /** Получатель отчёта включается песочницей и аудитом. */
    readonly onRoadDiagnostic?: (id: string, diagnostic: RoadDiagnostic) => void;
}

// ============================================
// 🛠️ ХЕЛПЕРЫ
// ============================================
function buildRoadPolygon(tessellated: TessellatedLine, cuts: readonly PlazaRoadCut[] = []): Ring | null {
    if (tessellated.center.length < 2) return null;
    if (cuts.length === 0) return roadRing(tessellated);
    // Дорога обрывается там, где её срезает площадь: полигон начинается на ребре среза
    let from = 0;
    let to = tessellated.center.length - 1;
    for (const cut of cuts) {
        if (cut.atStart) from = Math.max(from, cut.index);
        else to = Math.min(to, cut.index);
    }
    if (to - from < 1) return null; // дорога целиком под площадью

    const left = tessellated.left.slice(from, to + 1);
    const reversedRight = tessellated.right.slice(from, to + 1).reverse();
    return [...left, ...reversedRight];
}

function taperRoadApproach(
    line: TessellatedLine, side: Side, inset: number, ratio: number, length: number, lock: number, legacy = false,
): TessellatedLine {
    const arc = [0];
    for (let i = 1; i < line.center.length; i++) {
        const [x, y] = line.center[i];
        const [px, py] = line.center[i - 1];
        arc.push(arc[i - 1] + Math.hypot(x - px, y - py));
    }
    const distance = arc[arc.length - 1] - inset;
    if (distance <= 0 || length <= 0) return line;

    // У длинного закрепления оси сужение всё равно начинается перед входом.
    const transition = Math.min(Math.max(distance * 0.25, distance - lock), length);
    const factors = arc.map(travel => {
        const t = Math.max(0, Math.min(1, (distance - travel) / transition));
        return ratio + (1 - ratio) * t * t * (3 - 2 * t);
    });
    // У стандартного подхода сужаем уже построенные сечения. Для тесного
    // эталонного поворота сохранён прежний запасной вариант вдоль оси фасада.
    const [nx, ny] = rotatePoint([-1, 0], side);
    const edge = (points: Ring, sign: number): Ring => line.center.map(([x, y], i) => {
        const [px, py] = legacy ? [x + nx * sign * line.halfWidth, y + ny * sign * line.halfWidth] : points[i];
        return [x + (px - x) * factors[i], y + (py - y) * factors[i]];
    });
    return { ...line, left: edge(line.left, 1), right: edge(line.right, -1) };
}

// ============================================
// 🏭 ГЛАВНАЯ ФУНКЦИЯ
// ============================================
export function processTileGeometry(
    features: readonly TileFeature[],
    options?: ProcessOptions
): TileGeometryResult {
    console.log(`🏭 [GeometryProcessor] Начало обработки ${features.length} фич`);

    const seed = options?.noise?.enabled === false ? undefined : options?.noiseSeed;
    const citySettings = resolveNoiseSettings({ ...options?.noise, ...options?.noise?.byType?.city });
    const roadSettings = resolveNoiseSettings({ ...options?.noise, ...options?.noise?.byType?.road });
    const shapes = resolveShapeParams({ monastery: options?.monasteryShape, road: options?.roadShape });
    const model = options?.monasteryModel;
    const monasteryFeature = features.find(feature => feature.type === 'monastery');
    const road = monasteryFeature && model?.anchors.Anchor_Entrance ? monasteryRoad(features) : undefined;
    const turn = monasteryTurn(road?.side);
    const { size } = shapes.monastery;
    const monastery = monasteryFeature ? {
        ...shapes.monastery,
        featureId: monasteryFeature.id, turn,
        radius: model && modelRadius(model, size),
        footprint: model && modelFootprint(model, size, turn),
    } : undefined;
    const taper = road ? (line: TessellatedLine, lock: number, legacy = false) => taperRoadApproach(
        line, road.side, monasteryRoadInset(size), shapes.road.entranceWidthRatio, shapes.road.entranceTaperLength, lock, legacy,
    ) : undefined;

    const baseLines = new Map<string, TessellatedLine>();
    const areas = new Map<string, MultiPolygon>();
    const samples = new Map<string, ReturnType<typeof sampleRoad>>();
    const diagnostics = new Map<string, RoadDiagnostic>();
    const invalidRoads: string[] = [];
    for (const feature of features) {
        const geo = feature.geometry;
        if (!geo || feature.type === 'monastery') continue;
        if (geo.kind === 'area') areas.set(feature.id, [[tessellateArea(geo, options?.tessellation)]]);
        if (geo.kind !== 'line') continue;

        const axis = sampleRoad(geo, Math.max(roadSettings.endpointLockLength, roadSettings.boundaryEpsilon));
        const ribbon = buildLineRibbon(axis.center, geo.lineWidth / 2);
        let base = ribbon;
        let failure: ReturnType<typeof checkRoadRibbon>;
        if (taper && feature.id === road?.id) {
            base = taper(ribbon, axis.lock);
            failure = checkRoadRibbon(base, base);
            if (failure) {
                // У очень тесного поворота прежний вариант оставляет
                // поперечники параллельными фасаду. Регулярность такого
                // подхода определяется ходом между сечениями и простотой
                // контура: формула кривизны для нормальных сечений неприменима.
                base = taper(ribbon, axis.lock, true);
                if (checkRoadRibbon(base, base, 0, false)) failure = { ...failure, reason: 'базовая геометрия' };
            }
        } else {
            const invalid = checkRoadRibbon(base, base);
            if (invalid) failure = { ...invalid, reason: 'базовая геометрия' };
        }
        if (!failure) samples.set(feature.id, axis);
        if (failure?.reason === 'базовая геометрия') {
            invalidRoads.push(feature.id);
        }
        if (options?.onRoadDiagnostic) {
            const endLock = axis.arc[axis.arc.length - 1] - axis.lock;
            const unlocked = axis.arc.findIndex(s => s > axis.lock);
            diagnostics.set(feature.id, {
                base, scale: 0, ...failure,
                lockIndices: [unlocked < 0 ? axis.arc.length - 1 : unlocked - 1,
                    axis.arc.findIndex(s => s >= endLock)],
            });
        }
        baseLines.set(feature.id, base);
    }

    const noisedAreas = seed ? applyAreaNoise(areas, seed, citySettings) : areas;
    const baseTessellation = { areas: noisedAreas, lines: baseLines };
    const baseDecorations = generateDecorations(baseTessellation, options?.tessellation, options?.plaza);
    const baseSurface = { tessellation: baseTessellation, decorations: baseDecorations, monastery };
    const build = (
        surface: TileSurface,
        clipping = clipLines(surface.tessellation, surface.decorations),
    ): TileGeometryResult => {
        const { tessellation, decorations } = surface;
        const fields = computeFields(tessellation, clipping, decorations);
        return {
            ...surface, clipping, fields, assignments: assignFieldPolygons(features, fields),
            ...(invalidRoads.length > 0 ? { invalidRoads } : {}),
        };
    };

    const context = buildContext(features);
    const sampler = seed && samples.size > 0 ? createSampler(seed, roadSettings) : undefined;
    const plans = new Map<string, ReturnType<typeof prepareRoadDeformation>>();
    if (sampler) for (const feature of features) {
        const axis = samples.get(feature.id);
        const base = baseLines.get(feature.id);
        if (!axis || !base) continue;
        const sides = centerSides(feature);
        const isStraightThrough = sides.length === 2 && mod4(sides[1] - sides[0]) === 2;
        const multiplier = isStraightThrough ? roadSettings.straightMultiplier
            : sides.length === 2 ? roadSettings.cornerMultiplier
            : feature.id === road?.id ? roadSettings.monasteryApproachMultiplier
                : sides.some(side => context.cityArcSides.has(side)) ? roadSettings.cityApproachMultiplier
                    : baseDecorations.plazaCuts.has(feature.id) ? roadSettings.junctionMultiplier
                        : roadSettings.deadEndMultiplier;
        const plan = prepareRoadDeformation(
            axis, base, sampler, roadSettings, multiplier, isStraightThrough,
            line => taper && feature.id === road?.id ? taper(line, axis.lock) : line,
        );
        const diagnostic = diagnostics.get(feature.id);
        if (diagnostic) diagnostics.set(feature.id, { ...diagnostic, lockIndices: plan.lockIndices });
        if (plan.active) plans.set(feature.id, plan);
    }

    const lines = new Map(baseLines);
    const levels = new Map([...plans.keys()].map(id => [id, 0]));
    let result: TileGeometryResult | undefined;
    let baseline: TileGeometryResult | undefined;
    let baseClipping: ClippingResult | undefined;
    let pending = [...plans.keys()];
    // Каждый отказ снижает коэффициент хотя бы одной изменённой дороги.
    // Последний уровень возвращает проверенную базу и завершает поиск.
    while (pending.length > 0) {
        for (const id of pending) {
            const plan = plans.get(id)!;
            let level = levels.get(id)!;
            let diagnostic = diagnostics.get(id);
            for (; level < DEFORMATION_SCALES.length; level++) {
                const scale = DEFORMATION_SCALES[level];
                const attempt = plan.attempt(scale);
                if ('line' in attempt) {
                    lines.set(id, attempt.line);
                    if (diagnostic) diagnostics.set(id, { ...diagnostic, scale });
                    break;
                }
                if (diagnostic) diagnostic = { ...diagnostic, ...attempt };
            }
            levels.set(id, level);
        }
        const changed = [...plans.keys()].filter(id => lines.get(id) !== baseLines.get(id));
        if (changed.length === 0) break;
        const tessellation = { areas: noisedAreas, lines };
        const decorations = baseLines.size > 1
            ? generateDecorations(tessellation, options?.tessellation, options?.plaza)
            : baseDecorations;
        const surface = { tessellation, decorations, monastery };
        // Простая лента на пустом тайле делит его только своими портами:
        // проверка ленты уже запрещает новые контакты с границей.
        const checkTopology = baseLines.size > 1 || noisedAreas.size > 0 || !!monastery?.footprint;
        let conflict = checkTopology ? findRoadConflict(baseSurface, surface, changed) : undefined;
        if (!conflict) {
            const clipping = clipLines(tessellation, decorations);
            if (checkTopology) {
                baseClipping ??= clipLines(baseTessellation, baseDecorations);
                conflict = findClippingConflict(baseClipping, clipping, changed);
            }
            if (!conflict) {
                const candidate = build(surface, clipping);
                if (checkTopology) {
                    baseline ??= build(baseSurface, baseClipping);
                    conflict = findFieldConflict(baseline, candidate, changed);
                }
                if (!conflict) {
                    result = candidate;
                    break;
                }
            }
        }
        pending = conflict.ids;
        for (const id of pending) {
            levels.set(id, levels.get(id)! + 1);
            const diagnostic = diagnostics.get(id);
            if (diagnostic) diagnostics.set(id, { ...diagnostic, reason: conflict.reason, problem: undefined });
        }
    }
    for (const [id, diagnostic] of diagnostics) options?.onRoadDiagnostic?.(id, diagnostic);
    return result ?? baseline ?? build(baseSurface, baseClipping);
}

/**
 * У каждой области контакта ровно одна пара с общей площадью, в обе стороны.
 * Допустимый сдвиг ограничен одним рабочим шагом оси от фактического контура:
 * его форма и площадь могут меняться в этой зоне, включая сдвиг шва вдоль ленты.
 */
export function preservesRoadContacts(before: MultiPolygon, after: MultiPolygon): boolean {
    if (before.length !== after.length) return false;
    const matched = new Set<number>();
    for (const contact of after) {
        const matches = before.map((old, i) =>
            intersectPolygons([old], [contact], CONTACT_PRECISION).length > 0 ? i : -1,
        ).filter(i => i >= 0);
        if (matches.length !== 1 || matched.has(matches[0])) return false;
        const old = before[matches[0]];
        if (!polygonWithinOffset(contact, old, ROAD_SAMPLE_SPACING, CONTACT_PRECISION) ||
            !polygonWithinOffset(old, contact, ROAD_SAMPLE_SPACING, CONTACT_PRECISION)) return false;
        matched.add(matches[0]);
    }
    return true;
}

/** Контакты проверяются до обрезки и вычисления полей. */
function findRoadConflict(
    baseline: TileSurface,
    candidate: TileSurface,
    changed: readonly string[],
): RoadConflict | undefined {
    const cuts = (result: TileSurface, id: string) => result.decorations.plazaCuts.get(id) ?? [];
    const key = (cut: PlazaRoadCut) => String(cut.plazaIndex) + ':' + String(cut.atStart);
    const roadIds = [...candidate.tessellation.lines.keys()];
    if (candidate.decorations.plazas.length !== baseline.decorations.plazas.length ||
        roadIds.some(id => cuts(candidate, id).map(key).join() !== cuts(baseline, id).map(key).join())) {
        return { ids: [...changed], reason: 'перекрёсток' };
    }

    const roads = roadIds.map(id => {
        const beforeCuts = cuts(baseline, id);
        const afterCuts = cuts(candidate, id);
        const beforeLine = baseline.tessellation.lines.get(id)!;
        const afterLine = candidate.tessellation.lines.get(id)!;
        return {
            id, beforeLine, afterLine, beforeCuts, afterCuts,
            before: buildRoadPolygon(beforeLine, beforeCuts),
            after: buildRoadPolygon(afterLine, afterCuts),
            moved: changed.includes(id) || afterCuts.some((cut, i) => cut.index !== beforeCuts[i].index),
        };
    });
    const obstacles: { area: MultiPolygon; reason: RoadRejection }[] =
        [...candidate.tessellation.areas.values()].map(area => ({ area, reason: 'пересечение с городом' }));
    if (candidate.monastery?.footprint) {
        obstacles.push({ area: [candidate.monastery.footprint], reason: 'пересечение с монастырём' });
    }

    const intersections = (ring: Ring | null, area: MultiPolygon): MultiPolygon => {
        if (!ring) return [];
        const bounds = ringBounds(ring);
        return area.some(([outer]) => boundsOverlap(bounds, ringBounds(outer)))
            ? intersectPolygons([[ring]], area, CONTACT_PRECISION)
            : [];
    };
    const plazaContacts = (
        plaza: Ring, ring: Ring | null, line: TessellatedLine, cut: PlazaRoadCut | undefined,
    ): MultiPolygon | undefined => {
        if (cut) {
            const left = line.left[cut.index];
            const right = line.right[cut.index];
            if (!ring || !left || !right || !hasPlazaCut(plaza, left, right)) return undefined;
            // Если общее ребро разделяет поверхности, Clipper вызывать
            // не нужно. Если контур обходит срез, проверяем площадь точно.
            if (ringsSeparatedByEdge(ring, plaza, left, right)) return [];
        }
        return intersections(ring, [[plaza]]);
    };
    const conflicts = (ids: string[], reason: RoadRejection): RoadConflict => {
        const ownChanges = changed.filter(id => ids.includes(id));
        return { ids: ownChanges.length ? ownChanges : [...changed], reason };
    };
    for (const [i, road] of roads.entries()) {
        if (road.moved && (!road.before || !road.after)) return conflicts([road.id], 'перекрёсток');
        for (let j = i + 1; j < roads.length; j++) {
            const other = roads[j];
            if ((!road.moved && !other.moved) || !other.before || !other.after) continue;
            if (!preservesRoadContacts(intersections(road.before, [[other.before]]), intersections(road.after, [[other.after]]))) {
                return conflicts([road.id, other.id], 'пересечение дорог');
            }
        }
        if (road.moved) for (const { area, reason } of obstacles) {
            if (!preservesRoadContacts(intersections(road.before, area), intersections(road.after, area))) {
                return conflicts([road.id], reason);
            }
        }
        for (const [plazaIndex, plaza] of candidate.decorations.plazas.entries()) {
            const old = baseline.decorations.plazas[plazaIndex];
            if (!road.moved && old === plaza) continue;
            // Срез собственной площади уже задаёт предусмотренный контакт.
            // Проверяем сохранение общего ребра и отдельно проверяем площади
            // наложения вне среза, как у любой другой пары поверхностей.
            const before = plazaContacts(old, road.before, road.beforeLine, road.beforeCuts.find(cut => cut.plazaIndex === plazaIndex));
            const after = plazaContacts(plaza, road.after, road.afterLine, road.afterCuts.find(cut => cut.plazaIndex === plazaIndex));
            if (!before || !after || !preservesRoadContacts(before, after)) {
                return { ids: [...changed], reason: 'перекрёсток' };
            }
        }
    }
    return undefined;
}

function hasPlazaCut(plaza: Ring, left: Ring[number], right: Ring[number]): boolean {
    const equal = (a: Ring[number], b: Ring[number]) => a[0] === b[0] && a[1] === b[1];
    return plaza.some((a, i) => {
        const b = plaza[(i + 1) % plaza.length];
        return (equal(a, left) && equal(b, right)) || (equal(a, right) && equal(b, left));
    });
}

function findClippingConflict(
    baseline: ClippingResult, candidate: ClippingResult, changed: readonly string[],
): RoadConflict | undefined {
    const before = baseline.clippedLines;
    const after = candidate.clippedLines;
    const affected = [...new Set([...before.keys(), ...after.keys()])]
        .filter(id => before.get(id)?.length !== after.get(id)?.length);
    const ids = changed.filter(id => affected.includes(id));
    return affected.length ? { ids: ids.length ? ids : [...changed], reason: 'обрезка' } : undefined;
}

function findFieldConflict(
    baseline: TileGeometryResult, candidate: TileGeometryResult, changed: readonly string[],
): RoadConflict | undefined {
    // Считаем связные компоненты полей и сверяем их привязку к игровым
    // фичам. Эталон использует те же городские контуры, включая их шум.
    const holes = (result: TileGeometryResult) => result.fields.fieldPolygons.map(p => p.length).sort().join();
    if (holes(candidate) !== holes(baseline) ||
        [...baseline.assignments.fieldGeometries].some(([id, polygons]) =>
            candidate.assignments.fieldGeometries.get(id)?.length !== polygons.length ||
            candidate.assignments.fieldBinding?.get(id) !== baseline.assignments.fieldBinding?.get(id)) ||
        candidate.assignments.fieldGeometries.size !== baseline.assignments.fieldGeometries.size) {
        return { ids: [...changed], reason: 'поля' };
    }
    return undefined;
}

// ============================================
// ЭТАП 3: ДЕКОРАЦИИ
// ============================================
function generateDecorations(
    tessellation: TessellationResult,
    params?: Partial<TessellationParams>,
    plazaParams?: Partial<PlazaParams>
): DecorationResult {
    const junctions = generateJunctions(tessellation.lines, plazaParams);
    const plazaGeometries = junctions.map(junction => junction.geometry);

    // Прямые рёбра контура площади не дробим: часть из них общая с дорогами (срезы),
    // а добавленные посередине вершины лежали бы вне линии края после округления
    // координат в булевых операциях и давали осколки.
    const ringParams: Partial<TessellationParams> = {
        ...params,
        lineSubdivideThreshold: NO_SUBDIVIDE,
        minRingPoints: 3,
    };
    const plazas = plazaGeometries.map(geo => tessellateArea(geo, ringParams));

    const plazaCuts = new Map<string, PlazaRoadCut[]>();
    junctions.forEach((junction, plazaIndex) => {
        for (const cut of junction.cuts) {
            const list = plazaCuts.get(cut.roadId) ?? [];
            list.push({ plazaIndex, atStart: cut.atStart, index: cut.index });
            plazaCuts.set(cut.roadId, list);
        }
    });

    console.log(`🏛️ [Decorations] Сгенерировано ${plazas.length} площадей`);
    return { plazaGeometries, plazas, plazaCuts };
}

// ============================================
// ЭТАП 4: ОБРЕЗКА ДОРОГ
// ============================================
function clipLines(
    tessellation: TessellationResult,
    decorations: DecorationResult
): ClippingResult {
    const clippedLines = new Map<string, MultiPolygon>();
    const areaObstacles: Polygon[] = [];

    for (const mp of tessellation.areas.values()) {
        for (const polygon of mp) areaObstacles.push(polygon);
    }

    console.log(`✂️ [Clip] Препятствий: ${areaObstacles.length + decorations.plazas.length}`);

    for (const [id, tess] of tessellation.lines) {
        const cuts = decorations.plazaCuts.get(id) ?? [];
        // Площади, которые уже срезали эту дорогу, булевой операцией не вычитаем
        const ring = buildRoadPolygon(tess, cuts);
        if (!ring) {
            console.warn(`⚠️ [Clip] Дорога "${id}" полностью вырезана`);
            continue;
        }

        let clipped: MultiPolygon = [[ring]];

        // Вычитание у Clipper округляет координаты, поэтому его вызываем, только когда
        // препятствие может задеть дорогу: иначе дорога вернулась бы чуть сдвинутой
        const bounds = ringBounds(ring);
        const mayTouch = (obstacle: Ring): boolean => boundsOverlap(bounds, ringBounds(obstacle));

        for (const obstacle of areaObstacles) {
            if (!mayTouch(obstacle[0])) continue;
            clipped = subtractPolygons(clipped, [obstacle]);
            if (clipped.length === 0) break;
        }

        const owners = new Set(cuts.map(cut => cut.plazaIndex));
        for (let i = 0; i < decorations.plazas.length && clipped.length > 0; i++) {
            const plaza = decorations.plazas[i];
            if (!mayTouch(plaza)) continue;
            // Своя площадь стыкуется с дорогой по ребру среза: вычитать нечего.
            // Если же изогнутая дорога заходит на свою площадь, режем булевой операцией.
            if (owners.has(i) && !ringsOverlap(ring, plaza)) continue;
            clipped = subtractPolygons(clipped, [[plaza]]);
        }

        if (clipped.length > 0) {
            clippedLines.set(id, clipped);
        } else {
            console.warn(`⚠️ [Clip] Дорога "${id}" полностью вырезана`);
        }
    }

    return { clippedLines };
}

// ============================================
// ЭТАП 5: ВЫЧИСЛЕНИЕ ПОЛЕЙ
// ============================================
function computeFields(
    tessellation: TessellationResult,
    clipping: ClippingResult,
    decorations: DecorationResult
): FieldComputationResult {
    const obstacles: Polygon[] = [];

    for (const mp of tessellation.areas.values()) {
        for (const p of mp) obstacles.push(p);
    }
    for (const mp of clipping.clippedLines.values()) {
        for (const p of mp) obstacles.push(p);
    }
    for (const plaza of decorations.plazas) {
        obstacles.push([plaza]);
    }

    const fieldPolygons = computeFieldPolygons(obstacles);
    return { fieldPolygons };
}

// ============================================
// ЭТАП 6: ПРИВЯЗКА
// ============================================
function assignFieldPolygons(
    features: readonly TileFeature[],
    fields: FieldComputationResult
): AssignmentResult {
    const { fieldGeometries, methods } = assignFieldFeaturesDetailed(features, fields.fieldPolygons);
    return { fieldGeometries, fieldBinding: methods };
}

// ============================================
// 📤 ОБРАТНАЯ СОВМЕСТИМОСТЬ
// ============================================
/** @deprecated Используйте `processTileGeometry` */
export function computeTileGeometry(features: readonly TileFeature[]): {
    plazas: readonly Ring[];
    clippedLines: Map<string, MultiPolygon>;
    fieldGeometries: Map<string, MultiPolygon>;
} {
    const result = processTileGeometry(features);
    return {
        plazas: result.decorations.plazas,
        clippedLines: result.clipping.clippedLines as Map<string, MultiPolygon>,
        fieldGeometries: result.assignments.fieldGeometries as Map<string, MultiPolygon>,
    };
}
