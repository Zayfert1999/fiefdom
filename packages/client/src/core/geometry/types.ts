// packages/client/src/core/geometry/types.ts
// ============================================
// 📦 ОБЩИЕ ТИПЫ ГЕОМЕТРИЧЕСКОГО ПАЙПЛАЙНА
// ============================================
// Вынесены из geometryProcessor для разрыва
// циклической зависимости с geometryPostProcessor.
// ============================================
import type { Ring, Polygon, MultiPolygon } from '@fiefdom/shared/core/geometry.types';
import type { FoundationRect } from './monasteryPlacement';
import type { Side } from './generators/sides';
import type { TessellatedLine } from './tessellate';

/** Результат тесселяции всех фич тайла */
export interface TessellationResult {
    readonly areas: ReadonlyMap<string, MultiPolygon>;
    readonly lines: ReadonlyMap<string, TessellatedLine>;
}

/** Срез дороги площадью: дорога дальше идёт от вершины `index` (см. PlazaCut) */
export interface PlazaRoadCut {
    /** Индекс площади в `plazas` */
    readonly plazaIndex: number;
    readonly atStart: boolean;
    readonly index: number;
}

/** Результат генерации декораций (площади) */
export interface DecorationResult {
    readonly plazaGeometries: readonly import('@fiefdom/shared/core/geometry.types').AreaGeometry[];
    readonly plazas: readonly Ring[];
    /** id дороги → срезы площадями (дороги без перекрёстков здесь нет) */
    readonly plazaCuts: ReadonlyMap<string, readonly PlazaRoadCut[]>;
}

/** Результат обрезки дорог */
export interface ClippingResult {
    readonly clippedLines: ReadonlyMap<string, MultiPolygon>;
}

/** Результат вычисления полей */
export interface FieldComputationResult {
    readonly fieldPolygons: readonly Polygon[];
}

/** Результат привязки полей к фичам */
export interface AssignmentResult {
    /** Как каждое поле нашло полигон: по портам или запасным способом по meepleSpot */
    readonly fieldBinding?: ReadonlyMap<string, 'ports' | 'spot'>;
    readonly fieldGeometries: ReadonlyMap<string, MultiPolygon>;
}

/** Финальный результат процессора */
export interface MonasteryPlacement {
    readonly featureId: string;
    readonly size: number;
    readonly turn: Side;
    readonly roadId?: string;
    readonly flattenStrength: number;
    readonly footprint: FoundationRect;
}

export interface TileGeometryResult {
    readonly monastery?: MonasteryPlacement;
    readonly tessellation: TessellationResult;
    readonly decorations: DecorationResult;
    readonly clipping: ClippingResult;
    readonly fields: FieldComputationResult;
    readonly assignments: AssignmentResult;
}