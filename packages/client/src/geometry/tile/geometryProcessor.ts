// 🏭 ГЕОМЕТРИЧЕСКИЙ ПРОЦЕССОР ТАЙЛОВ
// Тесселирует города и дороги, проверяет деформации и привязывает поля и декорации к окончательной геометрии тайла.
import { logger } from '@/utils/logger';
import type { TileFeature } from '@fiefdom/shared/game/types';
import type { Ring, Polygon, MultiPolygon } from '@fiefdom/shared/geometry/types';
import {
    tessellateArea,
    sampleCity,
    sampleRoad,
    buildLineRibbon,
    type TessellatedLine,
    type TessellationParams,
} from './tessellate';
import { intersectPolygons, subtractPolygons } from '../math/booleanOps';
import { ringBounds, boundsOverlap, hasSelfIntersections, ringsTouch } from '../math/ringOverlap';
import { junctionPlacement, type JunctionProps } from './roads/junctionPlacement';
import { generateJunction, junctionPorts, junctionDepth, type JunctionParams } from './roads/junction';
import { computeFieldPolygons, assignFieldFeaturesDetailed } from './generators/field';
import { modelFootprint, modelRadius, monasteryRoad, monasteryRoadInset, monasteryTurn } from './monastery/monasteryPlacement';
import { buildContext, centerSides, cityArcSides, mod4 } from './generators/sides';
import type { MonasteryShapeParams, RoadShapeParams } from './generators/shapeParams';
import { createTileNoise, type CommonNoiseSettings, type CityNoiseSettings, type RoadDeformationSettings } from './geometryPostProcessor';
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
    JunctionRoadCut,
} from './types';

/** Порог дробления прямых, который ничего не дробит (юниты) */
const NO_SUBDIVIDE = 1e9;
const CONTACT_PRECISION = 4;
const GARDEN_CITY_GAP = 4;
type TileSurface = Pick<TileGeometryResult, 'tessellation' | 'decorations' | 'monastery'>;
type RoadObstacle = { id?: string; area: MultiPolygon; reason: RoadRejection };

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
    readonly junctionProps: JunctionProps;
    readonly noise: CommonNoiseSettings;
    readonly cityNoise: CityNoiseSettings;
    readonly roadDeformation: RoadDeformationSettings;
    /** Параметры тесселяции (плотность, min/max точек...) */
    readonly tessellation: TessellationParams;
    /** Глубина и радиус перекрёстка. */
    readonly junction: JunctionParams;
    readonly roadShape: RoadShapeParams;
    readonly monasteryShape: MonasteryShapeParams;
    readonly monasteryModel?: ModelMetadata;
    readonly garden?: TileGeometryResult['garden'];
    readonly gardenWallWidth?: number;
    readonly roadCurbWidthRatio?: number;
    readonly roadObstacles?: readonly Polygon[];
    /** Получатель отчёта включается песочницей и аудитом. */
    readonly onRoadDiagnostic?: (id: string, diagnostic: RoadDiagnostic) => void;
    readonly onCityDiagnostic?: (diagnostic: CityDiagnostic) => void;
}

// 🛠️ ХЕЛПЕРЫ
/** Индексы первого и последнего поперечника после срезов перекрёстков. */
export function roadSectionRange(line: TessellatedLine, cuts: readonly JunctionRoadCut[]): readonly [number, number] {
    let from = 0;
    let to = line.center.length - 1;
    for (const cut of cuts) {
        if (cut.atStart) from = Math.max(from, cut.index);
        else to = Math.min(to, cut.index);
    }
    return [from, to];
}

function buildRoadPolygon(line: TessellatedLine, cuts: readonly JunctionRoadCut[]): Ring | null {
    if (line.center.length < 2) return null;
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

// 🏭 ГЛАВНАЯ ФУНКЦИЯ
export function processTileGeometry(
    features: readonly TileFeature[],
    options: ProcessOptions
): TileGeometryResult {

    const { noiseSeed: seed, cityNoise: citySettings, roadDeformation: roadSettings } = options;
    const { citySampleSpacing, roadSampleSpacing } = options.tessellation;
    const { monasteryShape, roadShape } = options;
    const { garden } = options;
    const model = options.monasteryModel;
    const monasteryFeature = features.find(feature => feature.type === 'monastery');
    const road = monasteryFeature && model?.anchors.Anchor_Entrance ? monasteryRoad(features) : undefined;
    const turn = monasteryTurn(road?.side);
    const { size } = monasteryShape;
    const monastery = monasteryFeature ? {
        ...monasteryShape,
        featureId: monasteryFeature.id, turn,
        radius: model && modelRadius(model, size),
        footprint: model && modelFootprint(model, size, turn),
    } : undefined;
    const baseLines = new Map<string, TessellatedLine>();
    const axes = new Map<string, ReturnType<typeof sampleRoad>>();
    const areas = new Map<string, MultiPolygon>();
    const cities = new Map<string, MultiPolygon>();
    const diagnostics = new Map<string, RoadDiagnostic>();
    const invalidRoads = new Set<string>();
    const noise = seed && features.some(feature => feature.geometry?.kind === 'line' || feature.type === 'city')
        ? createTileNoise(seed, options.noise) : undefined;
    const context = buildContext(features);
    const ports = junctionPorts(features, context, road?.id);
    const halfWidth = Math.max(...features.flatMap(feature => ports.some(port => port.id === feature.id) &&
        feature.geometry?.kind === 'line' ? [feature.geometry.lineWidth / 2] : [0]));
    const depth = junctionDepth(halfWidth, options.junction);
    const finish = (id: string, axis: ReturnType<typeof sampleRoad>, line: TessellatedLine) =>
        id === road?.id ? taperRoadApproach(line, axis.arc, monasteryRoadInset(size),
            roadShape.entranceWidthRatio, roadShape.entranceTaperLength, axis.lock) : line;

    for (const feature of features) {
        const geo = feature.geometry;
        if (!geo || feature.type === 'monastery') continue;
        if (geo.kind === 'area') {
            if (feature.type === 'city') cities.set(feature.id, [[sampleCity(geo, citySampleSpacing)]]);
            else areas.set(feature.id, [[tessellateArea(geo, options.tessellation)]]);
            continue;
        }
        if (geo.kind !== 'line') continue;
        const axis = sampleRoad(geo, roadSettings.endpointLockLength, roadSampleSpacing,
            ports.some(port => port.id === feature.id) ? depth : undefined);
        const base = finish(feature.id, axis, buildLineRibbon(axis.center, geo.lineWidth / 2));
        if (checkRoadRibbon(base)) invalidRoads.add(feature.id);
        baseLines.set(feature.id, base);
        axes.set(feature.id, axis);
    }

    // Узел и дорожная лента делят один поперечник исходной дороги. Вся геометрия
    // за этим сечением закреплена, поэтому узел строится ровно один раз.
    const decorations = generateDecorations(baseLines, ports, options.tessellation, options.junction);
    const surface = (lines: typeof baseLines, surfaceAreas: CityAreas): TileSurface => ({
        tessellation: { lines, areas: surfaceAreas }, decorations, monastery,
    });
    const baseRings = new Map([...baseLines].map(([id, line]) =>
        [id, buildRoadPolygon(line, decorations.junctionCuts.get(id) ?? []) ?? []]));
    const staticAreas = (cityAreas: CityAreas): CityAreas => new Map([...areas, ...cityAreas]);
    const clippers = new WeakMap<CityAreas, ReturnType<typeof createRoadClipper>>();
    const build = (tile: TileSurface, rings = baseRings): TileGeometryResult => {
        const { areas } = tile.tessellation;
        let clip = clippers.get(areas);
        if (!clip) {
            clip = createRoadClipper(areas);
            clippers.set(areas, clip);
        }
        const clipping = clip(rings);
        const fields = computeFields(tile.tessellation, clipping, decorations);
        return { ...tile, garden, clipping, fields, assignments: assignFieldPolygons(features, fields) };
    };

    let baseCityTile: TileGeometryResult | undefined;
    let acceptedCityTile: TileGeometryResult | undefined;
    let checkCityContacts: ReturnType<typeof createCityContactCheck> | undefined;
    const before = surface(baseLines, staticAreas(cities));
    // У прямого угла диагональ половин стены выступает дальше самой кромки.
    // Резервируем этот вынос до выбора шума, пока контур можно ослабить.
    const gardenMargin = GARDEN_CITY_GAP + Math.SQRT1_2 * (options.gardenWallWidth ?? 0);
    const city = deformCities(cities, noise && noise(citySettings.areaFrequency), citySettings, candidate => {
        if (garden && !keepsGardenClear(candidate, garden.footprint, gardenMargin)) return 'зазор у сада';
        checkCityContacts ??= createCityContactCheck(cities, before, baseRings);
        const conflict = checkCityContacts(candidate);
        if (conflict) return conflict;
        // На свободном тайле корректный простой город с теми же портами
        // оставляет топологию поля неизменной.
        if (baseLines.size === 0 && areas.size === 0 && cities.size === 1 && [...cities.values()][0].length === 1) return;
        baseCityTile ??= build(before);
        const tile = build(surface(baseLines, staticAreas(candidate)));
        const topology = findTileConflict(baseCityTile, tile);
        if (topology) return topology;
        acceptedCityTile = tile;
        return undefined;
    });
    if (cities.size) options.onCityDiagnostic?.(city.diagnostic);
    const finalAreas = acceptedCityTile?.tessellation.areas ??
        (city.areas === cities ? before.tessellation.areas : staticAreas(city.areas));
    const reference = acceptedCityTile ?? baseCityTile;
    const sampler = roadSettings.noiseAmplitude ? noise && noise(roadSettings.noiseFrequency) : undefined;
    const obstacles: RoadObstacle[] =
        [...finalAreas].map(([id, area]) => ({ id, area, reason: 'пересечение с городом' }));
    if (monastery?.footprint) obstacles.push({ area: [monastery.footprint], reason: 'пересечение с монастырём' });
    const footprints = [...(options.roadObstacles ?? [])];
    if (garden) footprints.push(garden.footprint);
    for (const footprint of footprints) {
        obstacles.push({ area: [footprint], reason: 'препятствие' });
    }
    for (const ring of decorations.junctionRings) obstacles.push({ area: [[ring]], reason: 'перекрёсток' });

    const roadIds = [...axes.keys()].sort();
    const chooseRoads = (baseline?: TileGeometryResult) => {
        const acceptedRings = new Map(baseRings);
        const lines = new Map(baseLines);
        let lastTile = baseline;
        // Каждый кандидат проверяется против уже принятых лент и ещё неизменённых
        // базовых дорог. Порядок разрешения конфликтов задаётся идентификаторами.
        for (const id of roadIds) {
            const axis = axes.get(id)!;
            const base = baseLines.get(id)!;
            const cuts = decorations.junctionCuts.get(id) ?? [];
            const [start, end] = roadLocks(axis);
            const cut = cuts[0];
            const feature = features.find(item => item.id === id)!;
            const sides = centerSides(feature);
            const gate = sides.length === 1 && context.cityArcSides.has(sides[0]);
            const neighbours: RoadObstacle[] = [...acceptedRings].filter(([other]) => other !== id)
                .map(([, ring]) => ({ area: [[ring]] as MultiPolygon, reason: 'пересечение дорог' as const }));
            const constraints = [...obstacles, ...neighbours].map(({ area, reason, id: obstacleId }) => ({
                area, reason, bounds: area.map(([outer]) => ringBounds(outer)),
                contact: reason === 'пересечение с монастырём' && id === road?.id ||
                    reason === 'пересечение с городом' && gate && features.some(item =>
                        item.id === obstacleId && cityArcSides(centerSides(item)).includes(sides[0]))
                    ? areaContacts(baseRings.get(id)!, area) : [],
            }));
            const approach = constraints.flatMap(({ contact }) => contact.map(([outer]) => ringBounds(outer)));
            let fixedEnd = cut ? Math.min(end, cut.index - 1) : end;
            // Закрепляем секции с пятном входа целиком. Иначе изменение наклона
            // соседней подвижной секции может сдвинуть край уже внутри ворот.
            if (approach.length) for (let i = start; i < fixedEnd; i++) {
                const bounds = ringBounds([base.left[i], base.right[i], base.left[i + 1], base.right[i + 1]]);
                if (approach.some(limit => boundsOverlap(bounds, limit))) fixedEnd = i;
            }
            const lockIndices = [start, fixedEnd] as const;
            let accepted: { line: TessellatedLine; ring: Ring } | undefined;
            const validate = (line: TessellatedLine) => {
                const ring = line === base ? baseRings.get(id)! : buildRoadPolygon(line, cuts)!;
                const bounds = ringBounds(ring);
                for (const { area, reason, contact, bounds: limits } of constraints) {
                    const overlap = limits.some(limit => boundsOverlap(bounds, limit))
                        ? intersectPolygons([[ring]], area, CONTACT_PRECISION) : [];
                    if (contact.length || overlap.length) {
                        // Примыкание разрешено только в пятне контакта базовой ленты с её воротами или входом.
                        if (!preservesRoadContacts(contact, overlap) ||
                            subtractPolygons(overlap, contact).length) return { reason };
                    }
                }
                if (baseline && line !== base) {
                    lines.set(id, line);
                    acceptedRings.set(id, ring);
                    const candidate = build(surface(new Map(lines), finalAreas), acceptedRings);
                    lines.set(id, base);
                    acceptedRings.set(id, baseRings.get(id)!);
                    const failure = findTileConflict(baseline, candidate);
                    if (failure) return { reason: failure };
                    lastTile = candidate;
                }
                accepted = { line, ring };
                return undefined;
            };
            if (!baseline && constraints.length && !invalidRoads.has(id) && validate(base)) invalidRoads.add(id);
            const previousTile = lastTile;
            const chosen = seed && !invalidRoads.has(id)
                ? deformRoad(axis, base, lockIndices, roadSettings, JSON.stringify([options.instanceSeed ?? seed, id]),
                    sampler, constraints.flatMap(({ area }) => area.flat()), base.halfWidth * 2 * (options.roadCurbWidthRatio ?? 0),
                    line => finish(id, axis, line), validate)
                : { line: base, scale: 0, deformationScale: 0, candidates: 0, rejection: undefined };
            lines.set(id, chosen.line);
            if (accepted?.line === chosen.line) acceptedRings.set(id, accepted.ring);
            if (chosen.line === base) lastTile = previousTile;
            if (options.onRoadDiagnostic) diagnostics.set(id, {
                base, lockIndices, scale: chosen.scale, deformationScale: chosen.deformationScale,
                candidates: (diagnostics.get(id)?.candidates ?? 0) + chosen.candidates, maxOffset: 0,
                type: cut ? 'перекрёсток' : sides.length === 2 ? (mod4(sides[1] - sides[0]) === 2 ? 'прямая' : 'поворот')
                    : id === road?.id ? 'монастырь' : gate ? 'город' : 'тупик',
                ...(invalidRoads.has(id) ? { reason: 'базовая геометрия' } : chosen.rejection),
            });
        }
        return { lines, acceptedRings, lastTile };
    };

    const { lines, acceptedRings } = chooseRoads();
    const changed = roadIds.some(id => lines.get(id) !== baseLines.get(id));
    let result = changed ? build(surface(lines, finalAreas), acceptedRings) : reference ?? build(surface(baseLines, finalAreas));
    if (changed && (finalAreas.size > 0 || lines.size > 1 || obstacles.length > 0)) {
        const baseline = reference ?? build(surface(baseLines, finalAreas));
        // Если проверка полей выявила конфликт, ограниченный повторный проход
        // выбирает ленты по одной, проверяя поля вместе с остальными условиями.
        if (findTileConflict(baseline, result)) result = chooseRoads(baseline).lastTile ?? baseline;
    }
    if (invalidRoads.size) result = { ...result, invalidRoads: [...invalidRoads] };

    for (const [id, diagnostic] of diagnostics) {
        const line = result.tessellation.lines.get(id);
        const maxOffset = line ? Math.max(...line.center.map(([x, y], i) =>
            Math.hypot(x - diagnostic.base.center[i][0], y - diagnostic.base.center[i][1]))) : 0;
        options.onRoadDiagnostic?.(id, { ...diagnostic, maxOffset });
    }
    const props = options.junctionProps;
    if (props.enabled) {
        const propsObstacles = [...finalAreas.values()];
        if (monastery?.footprint) propsObstacles.push([monastery.footprint]);
        for (const footprint of footprints) propsObstacles.push([footprint]);
        const placements = result.decorations.junctions.flatMap(junction => {
            const site = junctionPlacement(junction, features, options.instanceSeed ?? options.noiseSeed ?? '',
                roadShape.width, props);
            if (!site) return [];
            const radius = site.size / 2;
            const footprint: Ring = Array.from({ length: 8 }, (_, i) => {
                const angle = i * Math.PI / 4;
                return [site.x + radius * Math.cos(angle), site.z + radius * Math.sin(angle)];
            });
            return propsObstacles.some(area => areaContacts(footprint, area).length) ? [] : [site];
        });
        if (placements.length) result = { ...result, junctionProps: placements };
    }
    return city.diagnostic.reason === 'базовая геометрия' ? { ...result, invalidCityBase: true } : result;
}

function areaContacts(ring: Ring | null, area: MultiPolygon): MultiPolygon {
    if (!ring?.length) return [];
    const bounds = ringBounds(ring);
    return area.some(([outer]) => boundsOverlap(bounds, ringBounds(outer)))
        ? intersectPolygons([[ring]], area, CONTACT_PRECISION) : [];
}

function keepsGardenClear(cities: CityAreas, garden: Polygon, margin: number): boolean {
    const [footprint] = garden;
    const bounds = ringBounds(footprint);
    for (const area of cities.values()) {
        for (const polygon of area) {
            const [outer] = polygon;
            if (!boundsOverlap(bounds, ringBounds(outer), margin)) continue;
            if (pointInPolygon(footprint[0], polygon) || pointInPolygon(outer[0], garden) ||
                polygon.some(ring => ringsTouch(ring, footprint, margin))) return false;
        }
    }
    return true;
}

function createCityContactCheck(
    before: CityAreas, surface: TileSurface, roadRings: ReadonlyMap<string, Ring>,
): (after: CityAreas) => CityRejection | undefined {
    const sites: { ring: Ring; reason: CityRejection; ends: Ring }[] = [];
    if (surface.monastery?.footprint) {
        sites.push({ ring: surface.monastery.footprint[0], reason: 'пересечение с монастырём', ends: [] });
    }
    for (const ring of surface.decorations.junctionRings) {
        sites.push({ ring, reason: 'перекрёсток', ends: [] });
    }
    for (const [id, line] of surface.tessellation.lines) {
        const [start, end] = roadSectionRange(line, surface.decorations.junctionCuts.get(id) ?? []);
        sites.push({ ring: roadRings.get(id)!, reason: 'вход дороги', ends: [line.center[start], line.center[end]] });
    }
    const inside = (point: Ring[number], area: MultiPolygon) => area.some(poly => pointInPolygon(point, poly));
    const references = [...before].map(([id, area]) => ({
        id,
        contacts: sites.map(site => ({
            ...site,
            overlap: areaContacts(site.ring, area),
            endsInside: site.ends.map(point => inside(point, area)),
        })),
    }));
    return after => {
        for (const { id, contacts } of references) {
            const city = after.get(id)!;
            for (const { ring, reason, ends, overlap, endsInside } of contacts) {
                if (!preservesRoadContacts(overlap, areaContacts(ring, city)) ||
                    ends.some((point, i) => endsInside[i] !== inside(point, city))) return reason;
            }
        }
    };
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

/** Итоговая проверка клиппинга и соответствия полей эталонной топологии. */
function findTileConflict(
    baseline: TileGeometryResult, candidate: TileGeometryResult,
): 'обрезка' | 'поля' | undefined {
    const before = baseline.clipping.clippedLines;
    const after = candidate.clipping.clippedLines;
    if (before.size !== after.size || [...before].some(([id, polygons]) =>
        polygons.map(p => p.length).sort().join() !== after.get(id)?.map(p => p.length).sort().join())) return 'обрезка';

    const holes = (result: TileGeometryResult) => result.fields.fieldPolygons.map(p => p.length).sort().join();
    if (holes(candidate) !== holes(baseline) ||
        [...baseline.assignments.fieldGeometries].some(([id, polygons]) =>
            candidate.assignments.fieldGeometries.get(id)?.length !== polygons.length ||
            candidate.assignments.fieldBinding?.get(id) !== baseline.assignments.fieldBinding?.get(id)) ||
        candidate.assignments.fieldGeometries.size !== baseline.assignments.fieldGeometries.size) return 'поля';
}

// ЭТАП 3: ДЕКОРАЦИИ
function generateDecorations(
    lines: ReadonlyMap<string, TessellatedLine>,
    ports: ReturnType<typeof junctionPorts>,
    params: TessellationParams,
    junctionParams: JunctionParams,
): DecorationResult {
    const junction = generateJunction(ports, lines, junctionParams);
    const junctions = junction ? [junction] : [];
    const junctionGeometries = junctions.map(junction => junction.geometry);

    // Прямые рёбра контура перекрёстка не дробим: часть из них общая с дорогами (срезы),
    // а добавленные посередине вершины лежали бы вне линии края после округления
    // координат в булевых операциях и давали осколки.
    const ringParams: TessellationParams = {
        ...params,
        lineSubdivideThreshold: NO_SUBDIVIDE,
        minRingPoints: 3,
    };
    const junctionRings = junctionGeometries.map(geo => tessellateArea(geo, ringParams));
    if (junctionRings.some(ring => ring.length < 3 || hasSelfIntersections(ring, true))) {
        throw new Error('Некорректный контур перекрёстка');
    }

    const junctionCuts = new Map<string, JunctionRoadCut[]>();
    junctions.forEach((junction, junctionIndex) => {
        for (const cut of junction.cuts) {
            const list = junctionCuts.get(cut.roadId) ?? [];
            list.push({ junctionIndex, atStart: cut.atStart, index: cut.index });
            junctionCuts.set(cut.roadId, list);
        }
    });
    return { junctions, junctionRings, junctionCuts };
}

// ЭТАП 4: ОБРЕЗКА ДОРОГ
function createRoadClipper(areas: CityAreas): (roadRings: ReadonlyMap<string, Ring>) => ClippingResult {
    const obstacles = [...areas.values()].flat().map(polygon => ({ polygon, bounds: ringBounds(polygon[0]) }));
    // В повторном проходе меняется одна лента. Остальные кольца и препятствия
    // сохраняют ссылочную идентичность, поэтому их можно повторно не обрезать.
    const cache = new WeakMap<Ring, { polygons: MultiPolygon; unclipped: boolean }>();

    const clipRing = (ring: Ring) => {
        let polygons: MultiPolygon = [[ring]];
        let unclipped = true;
        // Вычитание у Clipper округляет координаты, поэтому его вызываем, только когда
        // есть площадь пересечения, иначе координаты шва могли бы сдвинуться.
        const bounds = ringBounds(ring);
        for (const obstacle of obstacles) {
            if (!boundsOverlap(bounds, obstacle.bounds) ||
                !intersectPolygons(polygons, [obstacle.polygon], CONTACT_PRECISION).length) continue;
            polygons = subtractPolygons(polygons, [obstacle.polygon]);
            unclipped = false;
            if (polygons.length === 0) break;
        }

        if (polygons.length === 0) logger.warn('geometry', 'road-clipped-away', 'Полигон дороги полностью вырезан');
        return { polygons, unclipped };
    };
    return roadRings => {
        const clippedLines = new Map<string, MultiPolygon>();
        const unclippedLines = new Set<string>();
        for (const [id, ring] of roadRings) {
            if (ring.length < 3) continue;
            let result = cache.get(ring);
            if (!result) {
                result = clipRing(ring);
                cache.set(ring, result);
            }
            if (result.polygons.length) clippedLines.set(id, result.polygons);
            if (result.unclipped) unclippedLines.add(id);
        }
        return { clippedLines, unclippedLines };
    };
}

// ЭТАП 5: ВЫЧИСЛЕНИЕ ПОЛЕЙ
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
    for (const junction of decorations.junctionRings) {
        obstacles.push([junction]);
    }

    const fieldPolygons = computeFieldPolygons(obstacles);
    return { fieldPolygons };
}

// ЭТАП 6: ПРИВЯЗКА
function assignFieldPolygons(
    features: readonly TileFeature[],
    fields: FieldComputationResult
): AssignmentResult {
    const { fieldGeometries, methods } = assignFieldFeaturesDetailed(features, fields.fieldPolygons);
    return { fieldGeometries, fieldBinding: methods };
}

// 📤 ОБРАТНАЯ СОВМЕСТИМОСТЬ
