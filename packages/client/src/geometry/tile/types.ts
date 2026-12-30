// 📦 ОБЩИЕ ТИПЫ ГЕОМЕТРИЧЕСКОГО ПАЙПЛАЙНА
// Передают стадии обработки поверхностей, ошибки базовых контуров и лент
// и параметры размещения монастыря и дорожных декораций аудиту и рендереру.
import type { Ring, Polygon, MultiPolygon } from '@fiefdom/shared/geometry/types';
import type { JunctionPlacement } from './roads/junctionPlacement';
import type { Junction } from './roads/junction';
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

/** Общий поперечник дороги и перекрёстка: дорога дальше идёт от вершины `index` (см. JunctionCut) */
export interface JunctionRoadCut {
    /** Индекс перекрёстка в `junctionRings` */
    readonly junctionIndex: number;
    readonly atStart: boolean;
    readonly index: number;
}

/** Результат генерации перекрёстков */
export interface DecorationResult {
    readonly junctions: readonly Junction[];
    readonly junctionRings: readonly Ring[];
    /** id дороги → поперечники перекрёстков (дороги без перекрёстков здесь нет) */
    readonly junctionCuts: ReadonlyMap<string, readonly JunctionRoadCut[]>;
}

/** Результат обрезки дорог */
export interface ClippingResult {
    readonly clippedLines: ReadonlyMap<string, MultiPolygon>;
    /** Ленты, чьи кольца переданы напрямую, без булева вычитания. */
    readonly unclippedLines: ReadonlySet<string>;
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
