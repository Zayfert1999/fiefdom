// packages/client/src/geometry/tile/geometryProcessor.ts
// ============================================
// 🏭 ГЕОМЕТРИЧЕСКИЙ ПРОЦЕССОР ТАЙЛОВ
// ============================================
// Тесселирует города и дороги, проверяет деформации и привязывает поля и декорации к окончательной геометрии тайла.
// ============================================
import type { TileFeature } from '@fiefdom/shared/game/types';
import type { Ring, Polygon, MultiPolygon } from '@fiefdom/shared/geometry/types';
import {
    tessellateArea,
    sampleCity,
    sampleRoad,
    buildLineRibbon,
    resolveTessellationParams,
    type TessellatedLine,
    type TessellationParams,
} from './tessellate';
import { intersectPolygons, subtractPolygons } from '../math/booleanOps';
import { ringBounds, boundsOverlap, ringsSeparatedByEdge } from '../math/ringOverlap';
import { junctionPlacement, DEFAULT_JUNCTION_PROPS, type JunctionProps } from './roads/junctionPlacement';
import { generateJunctions, type PlazaParams } from './roads/plaza';
import { computeFieldPolygons, assignFieldFeaturesDetailed } from './generators/field';
import { modelFootprint, modelRadius, monasteryRoad, monasteryRoadInset, monasteryTurn } from './monastery/monasteryPlacement';
import { buildContext, centerSides, mod4 } from './generators/sides';
import { resolveShapeParams, type MonasteryShapeParams, type RoadShapeParams } from './generators/shapeParams';
import { createTileNoise, createRoadSampler, resolveCityNoise, resolveNoiseSettings, type NoiseOptions } from './geometryPostProcessor';
import { deformCities, type CityAreas, type CityDiagnostic, type CityRejection } from './cities/cityDeformation';
import { pointInPolygon } from '../math/pointInPolygon';
import {
    checkRoadRibbon,
    deformRoad,
    roadLocks,
    roadRing,
    type RoadDiagnostic,
    type RoadRejection,
} from './roads/roadDeformation';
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
    readonly instanceSeed?: string;
    readonly junctionProps?: JunctionProps;
    readonly noise?: NoiseOptions;
    /** Параметры тесселяции (плотность, min/max точек...) */
    readonly tessellation?: Partial<TessellationParams>;
    /** Параметры площадей на перекрёстках (глубина, радиус скругления...) */
    readonly plaza?: Partial<PlazaParams>;
    readonly roadShape?: Partial<RoadShapeParams>;
    readonly monasteryShape?: Partial<MonasteryShapeParams>;
    readonly monasteryModel?: ModelMetadata;
    /** Получатель отчёта включается песочницей и аудитом. */
    readonly onRoadDiagnostic?: (id: string, diagnostic: RoadDiagnostic) => void;
    readonly onCityDiagnostic?: (diagnostic: CityDiagnostic) => void;
}

// ============================================
// 🛠️ ХЕЛПЕРЫ
// ============================================
/** Индексы первого и последнего поперечника после срезов площадей. */
export function roadSectionRange(line: TessellatedLine, cuts: readonly PlazaRoadCut[]): readonly [number, number] {
    let from = 0;
    let to = line.center.length - 1;
    for (const cut of cuts) {
        if (cut.atStart) from = Math.max(from, cut.index);
        else to = Math.min(to, cut.index);
    }
    return [from, to];
}

function buildRoadPolygon(line: TessellatedLine, cuts: readonly PlazaRoadCut[]): Ring | null {
    if (cuts.length === 0) return roadRing(line);
    const [from, to] = roadSectionRange(line, cuts);
    if (from >= to) return null;
    return [...line.left.slice(from, to + 1), ...line.right.slice(from, to + 1).reverse()];
}

function taperRoadApproach(
    line: TessellatedLine, arc: readonly number[], inset: number, ratio: number, length: number, lock: number,
): TessellatedLine {
    const distance = arc[arc.length - 1] - inset;
    if (distance <= 0 || length <= 0) return line;

    // Профиль ширины привязан к длине исходной оси. Тогда шум не сдвигает
    // начало сужения и не меняет сечения у порта и входа.
    const transition = Math.min(Math.max(distance * 0.25, distance - lock), length);
    const factors = arc.map(travel => {
        const t = Math.max(0, Math.min(1, (distance - travel) / transition));
        return ratio + (1 - ratio) * t * t * (3 - 2 * t);
    });
    const edge = (points: Ring): Ring => points.map(([px, py], i) => {
        const [x, y] = line.center[i];
        return factors[i] === 1 ? points[i] : [x + (px - x) * factors[i], y + (py - y) * factors[i]];
    });
    return { ...line, left: edge(line.left), right: edge(line.right) };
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
    const citySettings = resolveCityNoise(options?.noise?.byType?.city);
    const roadSettings = resolveNoiseSettings({ ...options?.noise, ...options?.noise?.byType?.road });
    const { citySampleSpacing, roadSampleSpacing } = resolveTessellationParams(options?.tessellation);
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
    const baseLines = new Map<string, TessellatedLine>();
    const lines = new Map<string, TessellatedLine>();
    const areas = new Map<string, MultiPolygon>();
    const cities = new Map<string, MultiPolygon>();
    const diagnostics = new Map<string, RoadDiagnostic>();
    const invalidRoads: string[] = [];
    const noise = seed && features.some(feature => feature.geometry?.kind === 'line' || feature.type === 'city')
        ? createTileNoise(seed, roadSettings) : undefined;
    const sampler = seed && noise && features.some(feature => feature.geometry?.kind === 'line')
        ? createRoadSampler(seed, roadSettings, noise) : undefined;
    const context = options?.onRoadDiagnostic && buildContext(features);

    // Локальные кандидаты не зависят от площадей, соседних дорог и полей.
    for (const feature of features) {
        const geo = feature.geometry;
        if (!geo || feature.type === 'monastery') continue;
        if (geo.kind === 'area') {
            if (feature.type === 'city') cities.set(feature.id, [[sampleCity(geo, citySampleSpacing)]]);
            else areas.set(feature.id, [[tessellateArea(geo, options?.tessellation)]]);
            continue;
        }
        if (geo.kind !== 'line') continue;

        const axis = sampleRoad(geo, roadSettings.endpointLockLength, roadSampleSpacing);
        const lockIndices = roadLocks(axis);
        const finish = (line: TessellatedLine) => feature.id === road?.id ? taperRoadApproach(
            line, axis.arc, monasteryRoadInset(size), shapes.road.entranceWidthRatio,
            shapes.road.entranceTaperLength, axis.lock,
        ) : line;
        const base = finish(buildLineRibbon(axis.center, geo.lineWidth / 2));
        const invalid = checkRoadRibbon(base);
        const candidate = !invalid && sampler ? deformRoad(axis, base, lockIndices, sampler, roadSettings, finish)
            : { line: base, scale: 0 };
        if (invalid) {
            invalidRoads.push(feature.id);
        } else {
            baseLines.set(feature.id, base);
            lines.set(feature.id, candidate.line);
        }
        if (context) {
            const sides = centerSides(feature);
            diagnostics.set(feature.id, {
                base, lockIndices, scale: candidate.scale, maxOffset: 0,
                type: sides.length === 2 ? (mod4(sides[1] - sides[0]) === 2 ? 'прямая' : 'поворот')
                    : feature.id === road?.id ? 'монастырь'
                    : sides.some(side => context.cityArcSides.has(side)) ? 'город' : 'тупик',
                ...(invalid ? { ...invalid, reason: 'базовая геометрия' } : candidate.rejection),
            });
        }
    }

    const decorate = (roadLines: typeof lines, surfaceAreas: CityAreas): TileSurface => {
        const tessellation = { areas: surfaceAreas, lines: roadLines };
        return { tessellation, decorations: generateDecorations(tessellation, options?.tessellation, options?.plaza), monastery };
    };
    const clip = (surface: TileSurface) => clipLines(surface.tessellation, surface.decorations);
    const build = (surface: TileSurface, clipping = clip(surface)): TileGeometryResult => {
        const { tessellation, decorations } = surface;
        const fields = computeFields(tessellation, clipping, decorations);
        return {
            ...surface, clipping, fields, assignments: assignFieldPolygons(features, fields),
            ...(invalidRoads.length > 0 ? { invalidRoads } : {}),
        };
    };

    // Сначала проверяем город с эталонными дорогами. Затем дорожная проверка
    // работает уже с принятым контуром и сохраняет ограниченное число попыток.
    let baseCitySurface: TileSurface | undefined;
    let noisyRoadSurface: TileSurface | undefined;
    let baseTile: TileGeometryResult | undefined;
    let acceptedTile: TileGeometryResult | undefined;
    const city = deformCities(cities, noise?.(citySettings.areaFrequency), citySettings, candidate => {
        const baseSurface = baseCitySurface ??= decorate(baseLines, new Map([...areas, ...cities]));
        const surface = { ...baseSurface, tessellation: { areas: new Map([...areas, ...candidate]), lines: baseLines } };
        const contact = findCityConflict(cities, candidate, baseSurface,
            () => noisyRoadSurface ??= decorate(lines, baseSurface.tessellation.areas));
        if (contact) return contact;
        // У одного проверенного полигона без других препятствий связность
        // дополнения определяется неподвижными стыками и вложенностью колец.
        // Булева сверка нужна только там, где контур может изменить контакты.
        if (baseLines.size === 0 && areas.size === 0 && cities.size === 1 && [...cities.values()][0].length === 1) return;
        baseTile ??= build(baseSurface);
        const clipping = clip(surface);
        if (findClippingConflict(baseTile.clipping, clipping, [])) return 'обрезка';
        const tile = build(surface, clipping);
        if (findFieldConflict(baseTile, tile, [])) return 'поля';
        acceptedTile = tile;
        return undefined;
    });
    if (cities.size) options?.onCityDiagnostic?.(city.diagnostic);
    const noisedAreas = new Map([...areas, ...city.areas]);
    const acceptedBase = acceptedTile ?? baseTile;

    const changed = [...lines.keys()].filter(id => lines.get(id) !== baseLines.get(id));
    let result: TileGeometryResult;
    // Простая лента на пустом тайле делит его только неизменными портами.
    if (!changed.length || (lines.size === 1 && noisedAreas.size === 0 && !monastery?.footprint)) {
        result = acceptedBase ?? build(decorate(lines, noisedAreas));
    } else {
        const baseSurface = acceptedBase ?? decorate(baseLines, noisedAreas);
        const baseClipping = acceptedBase?.clipping ?? clip(baseSurface);
        let baseline = acceptedBase;
        const checkTile = (candidate: TileSurface, moved: string[]): TileGeometryResult | RoadConflict => {
            const contact = findRoadConflict(baseSurface, candidate, moved);
            if (contact) return contact;
            const clipping = clip(candidate);
            const split = findClippingConflict(baseClipping, clipping, moved);
            if (split) return split;
            const tile = build(candidate, clipping);
            baseline ??= build(baseSurface, baseClipping);
            return findFieldConflict(baseline, tile, moved) ?? tile;
        };
        const rollBack = ({ ids, reason }: RoadConflict) => {
            for (const id of ids) {
                lines.set(id, baseLines.get(id)!);
                const diagnostic = diagnostics.get(id);
                if (diagnostic) diagnostics.set(id, { ...diagnostic, scale: 0, reason, problem: undefined });
            }
        };
        const candidate = checkTile(noisyRoadSurface
            ? { ...noisyRoadSurface, tessellation: { areas: noisedAreas, lines } }
            : decorate(lines, noisedAreas), changed);
        if ('tessellation' in candidate) {
            result = candidate;
        } else {
            rollBack(candidate);
            const remaining = changed.filter(id => lines.get(id) !== baseLines.get(id));
            // После локального выбора допускается одна пересборка с откатом
            // затронутых дорог. При вторичном конфликте берём эталонный тайл.
            const retry = remaining.length ? checkTile(decorate(lines, noisedAreas), remaining) : undefined;
            if (retry && 'tessellation' in retry) {
                result = retry;
            } else {
                if (retry) rollBack({ ids: remaining, reason: retry.reason });
                result = baseline ?? build(baseSurface, baseClipping);
            }
        }
    }

    for (const [id, diagnostic] of diagnostics) {
        const line = result.tessellation.lines.get(id);
        const maxOffset = line ? Math.max(...line.center.map(([x, y], i) =>
            Math.hypot(x - diagnostic.base.center[i][0], y - diagnostic.base.center[i][1]))) : 0;
        const type = diagnostic.type === 'тупик' && result.decorations.plazaCuts.has(id) ? 'перекрёсток' : diagnostic.type;
        options?.onRoadDiagnostic?.(id, { ...diagnostic, type, maxOffset });
    }
    // Срезы и центры берём после возможного отката шума. Площадь у входа
    // в город или монастырь не обозначает самостоятельный дорожный узел.
    const props = options?.junctionProps ?? DEFAULT_JUNCTION_PROPS;
    if (props.enabled && result.decorations.junctions.length && !monastery) {
        const placements = result.decorations.junctions.flatMap((junction, i) => {
            if ([...city.areas.values()].some(area => areaContacts(result.decorations.plazas[i], area).length)) return [];
            return junctionPlacement(junction, features, options?.instanceSeed ?? options?.noiseSeed ?? '',
                shapes.road.width, props) ?? [];
        });
        if (placements.length) result = { ...result, junctionProps: placements };
    }
    return city.diagnostic.reason === 'базовая геометрия' ? { ...result, invalidCityBase: true } : result;
}

function areaContacts(ring: Ring | null, area: MultiPolygon): MultiPolygon {
    if (!ring) return [];
    const bounds = ringBounds(ring);
    return area.some(([outer]) => boundsOverlap(bounds, ringBounds(outer)))
        ? intersectPolygons([[ring]], area, CONTACT_PRECISION) : [];
}

function findCityConflict(
    before: CityAreas, after: CityAreas, surface: TileSurface, noisyRoads: () => TileSurface,
): CityRejection | undefined {
    for (const [id, city] of after) {
        const base = before.get(id)!;
        const changed = (ring: Ring | null) => !preservesRoadContacts(areaContacts(ring, base), areaContacts(ring, city));
        if (surface.monastery?.footprint && changed(surface.monastery.footprint[0])) return 'пересечение с монастырём';
        if (surface.decorations.plazas.some(changed)) return 'перекрёсток';
        for (const [roadId, line] of surface.tessellation.lines) {
            const cuts = surface.decorations.plazaCuts.get(roadId) ?? [];
            const inside = (p: Ring[number], polygons: MultiPolygon) => polygons.some(poly => pointInPolygon(p, poly));
            const [start, end] = roadSectionRange(line, cuts);
            const ring = buildRoadPolygon(line, cuts);
            const original = areaContacts(ring, base);
            const movedCity = areaContacts(ring, city);
            if (!preservesRoadContacts(original, movedCity) ||
                [line.center[start], line.center[end]].some(p => inside(p, base) !== inside(p, city))) return 'вход дороги';
            const noisy = noisyRoads();
            const movedLine = noisy.tessellation.lines.get(roadId);
            const movedCuts = noisy.decorations.plazaCuts.get(roadId) ?? [];
            if (!movedLine || (movedLine === line && !cuts.length && !movedCuts.length)) continue;
            const movedRing = buildRoadPolygon(movedLine, movedCuts);
            // Если дорога сама по себе проходила проверку контакта на
            // эталоне, комбинированный конфликт относится к городу.
            if (!preservesRoadContacts(movedCity, areaContacts(movedRing, city)) &&
                preservesRoadContacts(original, areaContacts(movedRing, base))) return 'вход дороги';
        }
    }
}

/** Связные контакты должны остаться в своих зонах. Изменение площади и формы допустимо. */
export function preservesRoadContacts(before: MultiPolygon, after: MultiPolygon): boolean {
    if (before.length !== after.length) return false;
    const matched = new Set<number>();
    for (const contact of after) {
        const matches = before.filter(old => intersectPolygons([old], [contact], CONTACT_PRECISION).length > 0);
        if (matches.length !== 1) return false;
        const index = before.indexOf(matches[0]);
        if (matched.has(index)) return false;
        matched.add(index);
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
        return areaContacts(ring, [[plaza]]);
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
            if (!preservesRoadContacts(areaContacts(road.before, [[other.before]]), areaContacts(road.after, [[other.after]]))) {
                return conflicts([road.id, other.id], 'пересечение дорог');
            }
        }
        if (road.moved) for (const { area, reason } of obstacles) {
            if (!preservesRoadContacts(areaContacts(road.before, area), areaContacts(road.after, area))) {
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
        .filter(id => before.get(id)?.map(p => p.length).sort().join() !== after.get(id)?.map(p => p.length).sort().join());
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
    return { junctions, plazaGeometries, plazas, plazaCuts };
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
            // Проверяем площадь пересечения, чтобы не пропустить ленту
            // через округление Clipper из-за одного пересечения габаритов.
            if (!mayTouch(obstacle[0]) || !intersectPolygons(clipped, [obstacle], CONTACT_PRECISION).length) continue;
            clipped = subtractPolygons(clipped, [obstacle]);
            if (clipped.length === 0) break;
        }

        for (const plaza of decorations.plazas) {
            if (!mayTouch(plaza) || !intersectPolygons(clipped, [[plaza]], CONTACT_PRECISION).length) continue;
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
