// packages/client/src/geometry/tile/generators/index.ts
// ============================================
// 🧩 ГЕНЕРАЦИЯ ГЕОМЕТРИИ ИЗ ПОРТОВ
// ============================================
// Генераторы производят ЧИСТЫЕ формы.
// Органическая неровность добавляется пост-процессором
// шума Перлина в geometryProcessor.
//
// Города и дороги строятся из портов. Монастырь представлен моделью,
// а генератор дороги получает только масштабированный якорь её входа.
// ============================================
import type {
    AreaGeometry,
    LineGeometry,
} from '@fiefdom/shared/geometry/types';
import type { TileFeature } from '@fiefdom/shared/game/types';
import { generateCity } from '../cities/city';
import { generateRoad } from '../roads/road';
import { resolveShapeParams, type ShapeParamsInput } from './shapeParams';
import { monasteryEntrance, monasteryRoad, monasteryRoadInset } from '../monastery/monasteryPlacement';
import type { ModelMetadata } from '../types';
import { buildContext, type Side } from './sides';

// ============================================
// 📤 ЭКСПОРТЫ
// ============================================
export { CITY_PARAMS } from '../cities/city';
export { ROAD_PARAMS } from '../roads/road';
export {
    DEFAULT_SHAPE_PARAMS,
    SHAPE_PARAM_LIMITS,
    resolveShapeParams,
    roadCornerRadiusFloor,
} from './shapeParams';
export type {
    CityShapeParams,
    MonasteryShapeParams,
    RoadShapeParams,
    ShapeParams,
    ShapeParamsInput,
} from './shapeParams';
export { generatePlazas, generateJunctions, DEFAULT_PLAZA_PARAMS, resolvePlazaParams } from '../roads/plaza';
export type { PlazaCut, Junction } from '../roads/plaza';
export type { PlazaParams } from '../roads/plaza';
export { computeFieldPolygons, assignFieldFeatures } from './field';

// ============================================
// ⚙️ ОПЦИИ (БЕЗ seed и jitter)
// ============================================
export interface GenerateOptions {
    /**
     * Параметры форм городов, монастырей и дорог (shapes в geometryParams.json).
     * Недостающее достраивается значениями по умолчанию.
     */
    readonly shapes?: ShapeParamsInput;
    readonly monasteryModel?: ModelMetadata;
}

export interface GeneratedGeometries {
    readonly geometries: ReadonlyMap<string, AreaGeometry | LineGeometry>;
    readonly warnings: readonly string[];
}

// ============================================
// 🛠️ ХЕЛПЕРЫ
// ============================================

// ============================================
// 📤 ГЕНЕРАЦИЯ
// ============================================
export function generateFeatureGeometries(
    features: readonly TileFeature[],
    options: GenerateOptions = {},
): GeneratedGeometries {
    const shapes = resolveShapeParams(options.shapes);
    const ctx = buildContext(features);
    const access = options.monasteryModel && features.some(f => f.type === 'monastery') ? monasteryRoad(features) : undefined;
    // Генератор рисует тупик от северной стороны и затем поворачивает его
    // к реальному порту. Поэтому вход тоже переводим в северную ориентацию.
    const entrance = options.monasteryModel && access && monasteryEntrance(options.monasteryModel, shapes.monastery.size, 2);

    const geometries = new Map<string, AreaGeometry | LineGeometry>();
    const warnings: string[] = [];
    const arcDepth = new Map<Side, number>();

    // 1. Города
    for (const f of features) {
        if (f.type !== 'city') continue;
        const res = generateCity(f, ctx, shapes.city);
        if (!res) {
            warnings.push(`city "${f.id}": неподдерживаемые порты [${f.ports.join(', ')}]`);
            continue;
        }
        geometries.set(f.id, res.geometry);
        for (const [side, depth] of res.arcDepth) arcDepth.set(side, depth);
    }

    // 2. Дороги
    for (const f of features) {
        if (f.type !== 'road') continue;
        const approach = entrance && f.id === access?.id
            ? { entrance, inset: monasteryRoadInset(shapes.monastery.size) }
            : undefined;
        const res = generateRoad(f, ctx, arcDepth, shapes.road, shapes.city.roadArcDepth, approach);
        if (!res) {
            warnings.push(`road "${f.id}": неподдерживаемые порты [${f.ports.join(', ')}]`);
            continue;
        }
        geometries.set(f.id, res.geometry);
    }

    return { geometries, warnings };
}

/**
 * Возвращает копию фич с сгенерированной геометрией.
 */
export function withGeneratedGeometry(
    features: readonly TileFeature[],
    options: GenerateOptions = {},
    onWarning?: (message: string) => void,
): TileFeature[] {
    const { geometries, warnings } = generateFeatureGeometries(features, options);
    if (onWarning) warnings.forEach(onWarning);
    return features.map(f => {
        const geometry = geometries.get(f.id);
        return geometry ? { ...f, geometry } : f;
    });
}
