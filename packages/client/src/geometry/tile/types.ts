// 📦 ОБЩИЕ ТИПЫ ГЕОМЕТРИЧЕСКОГО ПАЙПЛАЙНА
// Передают стадии обработки поверхностей, ошибки базовых контуров и лент
// и параметры размещения монастыря и дорожных декораций аудиту и рендереру.
import type { Ring, Polygon, MultiPolygon } from '@fiefdom/shared/geometry/types';
import type { JunctionPlacement } from './roads/junctionPlacement';
import type { Junction } from './roads/plaza';
import type { Side } from './generators/sides';
import type { TessellatedLine } from './tessellate';

type ModelPoint = readonly [number, number, number];

/** Габариты и именованные якоря GLB в координатах относительно origin модели. */
export interface ModelMetadata {
    readonly bounds: { readonly min: ModelPoint; readonly max: ModelPoint };
    readonly anchors: Readonly<Partial<Record<string, ModelPoint>>>;
}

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
    readonly junctions: readonly Junction[];
    readonly plazaGeometries: readonly import('@fiefdom/shared/geometry/types').AreaGeometry[];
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

/** Экземпляр модели и параметры локального рельефа в координатах тайла. */
export interface MonasteryPlacement {
    readonly featureId: string;
    readonly size: number;
    readonly turn: Side;
    readonly groundLevel: number;
    readonly flattenStrength: number;
    readonly flattenFade: number;
    readonly radius?: number;
    /** Проекция габаритов для SVG и поиска свободного места для мипла поля. */
    readonly footprint?: Polygon;
}

/** Финальный результат процессора геометрии тайла. */
export interface TileGeometryResult {
    readonly garden?: { readonly x: number; readonly z: number; readonly rotation: number; readonly size: number;
        readonly radius: number; readonly footprint: Polygon;
        readonly groundLevel: number; readonly flattenStrength: number; readonly flattenFade: number };
    readonly junctionProps?: readonly JunctionPlacement[];
    /** Ошибка эталонного контура обнаружена до применения шума. */
    readonly invalidCityBase?: boolean;
    readonly invalidRoads?: readonly string[];
    readonly monastery?: MonasteryPlacement;
    readonly tessellation: TessellationResult;
    readonly decorations: DecorationResult;
    readonly clipping: ClippingResult;
    readonly fields: FieldComputationResult;
    readonly assignments: AssignmentResult;
}
