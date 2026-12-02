// packages/client/src/core/geometry/geometryProcessor.ts
// ============================================
// 🏭 ГЕОМЕТРИЧЕСКИЙ ПРОЦЕССОР ТАЙЛОВ
// ============================================
// Тесселирует дороги и города, вычисляет площади и связывает оставшееся
// поле с игровыми фичами. Модель монастыря передаётся отдельно от поверхностей.
// ============================================
import type { TileFeature } from '@fiefdom/shared/core/types';
import type { Ring, Polygon, MultiPolygon } from '@fiefdom/shared/core/geometry.types';
import {
    tessellateArea,
    tessellateLine,
    type TessellatedLine,
    type TessellationParams,
} from './tessellate';
import { subtractPolygons } from './booleanOps';
import { countSelfIntersections, ringsOverlap, ringBounds, boundsOverlap } from './ringOverlap';
import { generateJunctions, type PlazaParams } from './generators/plaza';
import { computeFieldPolygons, assignFieldFeaturesDetailed } from './generators/field';
import { modelFootprint, modelRadius, monasteryRoad, monasteryRoadInset, monasteryTurn } from './monasteryPlacement';
import { rotatePoint, type Side } from './generators/sides';
import { resolveShapeParams, type MonasteryShapeParams, type RoadShapeParams } from './generators/shapeParams';
import { applyGeometryNoise, type NoiseOptions } from './geometryPostProcessor';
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
}

// ============================================
// 🛠️ ХЕЛПЕРЫ
// ============================================
function buildRoadPolygon(tessellated: TessellatedLine, cuts: readonly PlazaRoadCut[] = []): Ring | null {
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

function taperRoadApproach(line: TessellatedLine, side: Side, inset: number, ratio: number, length: number): TessellatedLine {
    const arc = [0];
    for (let i = 1; i < line.center.length; i++) {
        const [x, y] = line.center[i];
        const [px, py] = line.center[i - 1];
        arc.push(arc[i - 1] + Math.hypot(x - px, y - py));
    }
    const distance = arc[arc.length - 1] - inset;
    if (distance <= 0) return line;

    const transition = Math.min(distance, length);
    const factors = arc.map(travel => {
        const t = Math.max(0, Math.min(1, (distance - travel) / transition));
        return ratio + (1 - ratio) * t * t * (3 - 2 * t);
    });
    // Строим поперечные сечения вдоль поперечной оси порта, чтобы широкие полосы на коротком повороте не самопересекались.
    const [nx, ny] = rotatePoint([-1, 0], side);
    const edge = (sign: number): Ring => line.center.map(([x, y], i) => {
        const halfWidth = sign * line.halfWidth * factors[i];
        return [x + nx * halfWidth, y + ny * halfWidth];
    });
    return { ...line, left: edge(1), right: edge(-1) };
}

// ============================================
// 🏭 ГЛАВНАЯ ФУНКЦИЯ
// ============================================
export function processTileGeometry(
    features: readonly TileFeature[],
    options?: ProcessOptions
): TileGeometryResult {
    console.log(`🏭 [GeometryProcessor] Начало обработки ${features.length} фич`);

    // Этап 1: Тесселяция
    let tessellation = tessellate(features, options?.tessellation);
    const original = tessellation;

    // Этап 2: 🌊 Шум Перлина
    if (options?.noiseSeed) {
        tessellation = applyGeometryNoise(tessellation, {
            seed: options.noiseSeed,
            ...options.noise,
        });
    }

    const monasteryFeature = features.find(feature => feature.type === 'monastery');
    const shapes = resolveShapeParams({ monastery: options?.monasteryShape, road: options?.roadShape });
    const model = options?.monasteryModel;
    const road = monasteryFeature && model?.anchors.Anchor_Entrance ? monasteryRoad(features) : undefined;
    const turn = monasteryTurn(road?.side);
    const { size } = shapes.monastery;
    const monastery = monasteryFeature ? {
        ...shapes.monastery,
        featureId: monasteryFeature.id, turn,
        radius: model && modelRadius(model, size),
        footprint: model && modelFootprint(model, size, turn),
    } : undefined;
    if (road) {
        const line = tessellation.lines.get(road.id);
        const { entranceWidthRatio, entranceTaperLength } = shapes.road;
        if (line) {
            const taper = (approach: TessellatedLine) =>
                taperRoadApproach(approach, road.side, monasteryRoadInset(size), entranceWidthRatio, entranceTaperLength);
            const approach = taper(line);
            const ring = buildRoadPolygon(approach);
            // Сохраняем шум, пока полоса дороги остаётся простой. Сильные
            // отклонения на коротком повороте иногда пересекают края полосы.
            const clean = original.lines.get(road.id)!;
            const lines = new Map(tessellation.lines);
            lines.set(road.id, ring && countSelfIntersections(ring) ? taper(clean) : approach);
            tessellation = { ...tessellation, lines };
        }
    }

    // Этап 3: Декорации (площади)
    const decorations = generateDecorations(tessellation, options?.tessellation, options?.plaza);

    // Этап 4: Обрезка дорог
    const clipping = clipLines(tessellation, decorations);

    // Этап 5: Вычисление полей
    const fields = computeFields(tessellation, clipping, decorations);

    // Этап 6: Привязка
    const assignments = assignFieldPolygons(features, fields);

    console.log(
        `✅ [GeometryProcessor] Завершено: ` +
        `${tessellation.areas.size} областей, ${tessellation.lines.size} дорог, ` +
        `${decorations.plazas.length} площадей, ${fields.fieldPolygons.length} полей, ` +
        `${assignments.fieldGeometries.size} привязок`
    );

    return { tessellation, decorations, clipping, fields, assignments, monastery };
}

// ... [функции tessellate, generateDecorations, clipLines,
//      computeFields, assignFieldPolygons, computeTileGeometry
//      остаются БЕЗ ИЗМЕНЕНИЙ из текущей версии] ...

// ============================================
// ЭТАП 1: ТЕССЕЛЯЦИЯ
// ============================================
function tessellate(
    features: readonly TileFeature[],
    params?: Partial<TessellationParams>
): TessellationResult {
    const areas = new Map<string, MultiPolygon>();
    const lines = new Map<string, TessellatedLine>();

    for (const feature of features) {
        // Старые описания тайлов могут содержать нарисованный контур
        // монастыря. Поле проходит под моделью, поэтому этот контур игнорируем.
        if (feature.type === 'monastery') continue;
        if (!feature.geometry) continue;
        if (feature.geometry.kind === 'derived') continue;

        if (feature.geometry.kind === 'area') {
            const ring = tessellateArea(feature.geometry, params);
            areas.set(feature.id, [[ring]]);
            console.log(`📐 [Tessellate] Area "${feature.id}": ${ring.length} точек`);
        } else if (feature.geometry.kind === 'line') {
            const tessellated = tessellateLine(feature.geometry, params);
            lines.set(feature.id, tessellated);
            console.log(
                `📐 [Tessellate] Line "${feature.id}": ` +
                `${tessellated.center.length} точек оси`
            );
        }
    }

    return { areas, lines };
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
