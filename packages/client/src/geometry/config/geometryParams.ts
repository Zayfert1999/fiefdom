/** Контракт, проверка и сериализация геометрии. Профили шаблонов нужны песочнице для настройки шума и зерна. */
import {
    resolveShapeParams,
    type ShapeParams,
    type ShapeParamsInput,
} from '../tile/generators/shapeParams';
import { DEFAULT_JUNCTION_PROPS, type JunctionProps } from '../tile/roads/junctionPlacement';
import { resolvePlazaParams, type PlazaParams } from '../tile/roads/plaza';
import {
    resolveSpotParams,
    type SpotParams,
} from '../tile/spots';
import {
    resolveCityNoise,
    resolveCommonNoise,
    resolveRoadNoise,
    type CommonNoiseSettings,
    type CityNoiseSettings,
    type RoadNoiseSettings,
    type NoiseByType,
    type NoiseFeatureType,
} from '../tile/geometryPostProcessor';
import {
    resolveTessellationParams,
    type TessellationParams,
} from '../tile/tessellate';
import {
    resolveMeshParams,
    type MeshParams,
    type MeshParamsInput,
} from '../tile/tileMesh';
import {
    resolveWallParams,
    type WallParams,
    type WallParamsInput,
} from '../city/walls/wallParams';
import {
    resolveTownParams,
    type TownParams,
    type TownParamsInput,
} from '../city/town/townParams';
import {
    DEFAULT_ROAD_CURBS, DEFAULT_ROAD_BOLLARDS, ROAD_CURB_LIMITS, ROAD_BOLLARD_LIMITS,
    resolveRoadDetails, type RoadCurbParams, type RoadBollardParams,
} from '../tile/roads/curbParams';
import type { NatureCategory, NatureParams } from '../tile/naturePlacement';
import geometryPreset from './geometryConfig';
import { configRecord, validateConfigShape } from '../../configValidation';

// ============================================
// 📦 ТИПЫ
// ============================================

/** Настройки конкретного тайла (ключ — id тайла) */
export interface TileParamOverride {
    /** Seed шума вместо id тайла: «этот тайл вышел некрасивым — берём другой seed» */
    seed?: string;
    /** Свои настройки шума поверх общих */
    noise?: Partial<CommonNoiseSettings>;
    noiseByType?: NoiseByType;
}

export interface GeometryParams {
    /** Формы городов, монастырей и дорог */
    shapes: ShapeParams;
    tessellation: TessellationParams;
    noise: CommonNoiseSettings;
    noiseByType: { city: CityNoiseSettings; road: RoadNoiseSettings };
    plaza: PlazaParams;
    junctionProps: JunctionProps;
    roadCurbs: RoadCurbParams;
    roadBollards: RoadBollardParams;
    nature: NatureParams;
    spots: SpotParams;
    mesh: MeshParams;
    /** Городские стены: башни, ворота, зубцы. В хэш бандлов тайлов не входят */
    walls: WallParams;
    /** Застройка городов: площадь, улицы, дома. В хэш бандлов тайлов не входит */
    town: TownParams;
    tiles: Record<string, TileParamOverride>;
}

/** Любая часть параметров: недостающее достраивается значениями по умолчанию */
export interface GeometryParamsInput {
    shapes?: ShapeParamsInput;
    tessellation?: Partial<TessellationParams>;
    noise?: Partial<CommonNoiseSettings>;
    noiseByType?: NoiseByType;
    plaza?: Partial<PlazaParams>;
    junctionProps?: Partial<JunctionProps>;
    roadCurbs?: Partial<RoadCurbParams>;
    roadBollards?: Partial<RoadBollardParams>;
    nature?: NatureParams;
    spots?: Partial<SpotParams>;
    mesh?: MeshParamsInput;
    walls?: WallParamsInput;
    town?: TownParamsInput;
    tiles?: Record<string, TileParamOverride>;
}

export const NOISE_FEATURE_TYPES: readonly NoiseFeatureType[] = ['city', 'road'];

// ============================================
// 🔧 НОРМАЛИЗАЦИЯ
// ============================================

/** Проверяет полную секцию перед применением пресета, сохраняя исходные значения. */
function readNature(input: unknown): NatureParams {
    if (!configRecord(input)) throw new Error('nature: ожидался объект.');
    if (typeof input.enabled !== 'boolean') throw new Error('nature.enabled: ожидалось true или false.');
    const clearance = input.clearance;
    if (!configRecord(clearance)) throw new Error('nature.clearance: ожидался объект.');
    const gap = (key: keyof NatureParams['clearance']) => {
        const value = clearance[key];
        if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
            throw new Error(`nature.clearance.${key}: ожидалось конечное неотрицательное число.`);
        }
        return value;
    };
    const distribution = (category: NatureCategory): NatureParams[NatureCategory] => {
        const value = input[category];
        if (!configRecord(value)) throw new Error(`nature.${category}: ожидался объект.`);
        const range = (key: 'count' | 'scale'): readonly [number, number] => {
            const pair = value[key];
            const path = `nature.${category}.${key}`;
            if (!Array.isArray(pair) || pair.length !== 2) throw new Error(`${path}: ожидался диапазон [минимум, максимум].`);
            const [min, max] = pair;
            if (typeof min !== 'number' || typeof max !== 'number' || !Number.isFinite(min) || !Number.isFinite(max)) {
                throw new Error(`${path}: значения должны быть конечными числами.`);
            }
            if (min > max) throw new Error(`${path}: минимум превышает максимум.`);
            if (key === 'count' && (min < 0 || !Number.isSafeInteger(min) || !Number.isSafeInteger(max))) {
                throw new Error(`${path}: количество должно быть неотрицательным безопасным целым числом.`);
            }
            if (key === 'scale' && min <= 0) throw new Error(`${path}: масштаб должен быть положительным.`);
            return [min, max];
        };
        return { count: range('count'), scale: range('scale') };
    };
    return {
        enabled: input.enabled,
        trees: distribution('trees'), bushes: distribution('bushes'), rocks: distribution('rocks'),
        clearance: { road: gap('road'), city: gap('city'), monastery: gap('monastery'), tileEdge: gap('tileEdge'), meeple: gap('meeple') },
    };
}

// Диапазоны природных пропсов читаются как пары, чтобы сохранить их тип.
const shippedNature = readNature(geometryPreset.nature);

/**
 * Приводит частичные настройки шума к допустимым диапазонам,
 * сохраняя только те ключи, которые были заданы.
 */
function normalizeNoisePartial<T extends object>(
    partial: Partial<T> | undefined,
    resolved: T,
): Partial<T> | undefined {
    if (!partial) return undefined;

    const result: Partial<T> = {};
    for (const key of Object.keys(resolved) as (keyof T)[]) {
        if (partial[key] !== undefined) result[key] = resolved[key];
    }
    return Object.keys(result).length > 0 ? result : undefined;
}

function normalizeNoiseByType(input?: NoiseByType): NoiseByType {
    const city = normalizeNoisePartial(input?.city, resolveCityNoise(input?.city));
    const road = normalizeNoisePartial(input?.road, resolveRoadNoise(input?.road));
    return { ...(city && { city }), ...(road && { road }) };
}

/** Достраивает любой ввод до полного набора параметров */
export function resolveGeometryParams(input: GeometryParamsInput = {}): GeometryParams {
    const ratio = (value: number | undefined, fallback: number) =>
        typeof value === 'number' && Number.isFinite(value) ? Math.min(2, Math.max(0.1, value)) : fallback;
    const noise = resolveCommonNoise(input.noise);
    const noiseByType = { city: resolveCityNoise(input.noiseByType?.city), road: resolveRoadNoise(input.noiseByType?.road) };

    const tiles: Record<string, TileParamOverride> = Object.create(null);
    for (const tileId of Object.keys(input.tiles ?? {}).sort()) {
        const raw = input.tiles![tileId];
        const seed = typeof raw?.seed === 'string' && raw.seed.trim() ? raw.seed.trim() : undefined;
        const tileNoise = normalizeNoisePartial(raw?.noise, resolveCommonNoise(raw?.noise));
        const tileNoiseByType = normalizeNoiseByType(raw?.noiseByType);
        if (seed === undefined && tileNoise === undefined && !Object.keys(tileNoiseByType).length) continue;
        tiles[tileId] = {
            ...(seed !== undefined ? { seed } : {}),
            ...(tileNoise ? { noise: tileNoise } : {}),
            ...(Object.keys(tileNoiseByType).length ? { noiseByType: tileNoiseByType } : {}),
        };
    }

    return {
        shapes: resolveShapeParams(input.shapes),
        tessellation: resolveTessellationParams(input.tessellation),
        noise,
        noiseByType,
        plaza: resolvePlazaParams(input.plaza),
        junctionProps: {
            enabled: input.junctionProps?.enabled ?? DEFAULT_JUNCTION_PROPS.enabled,
            wellSizeRatio: ratio(input.junctionProps?.wellSizeRatio, DEFAULT_JUNCTION_PROPS.wellSizeRatio),
            signpostSizeRatio: ratio(input.junctionProps?.signpostSizeRatio, DEFAULT_JUNCTION_PROPS.signpostSizeRatio),
        },
        roadCurbs: resolveRoadDetails(DEFAULT_ROAD_CURBS, ROAD_CURB_LIMITS, input.roadCurbs),
        roadBollards: resolveRoadDetails(DEFAULT_ROAD_BOLLARDS, ROAD_BOLLARD_LIMITS, input.roadBollards),
        nature: input.nature ?? structuredClone(shippedNature),
        spots: resolveSpotParams(input.spots),
        mesh: resolveMeshParams(input.mesh),
        walls: resolveWallParams(input.walls),
        town: resolveTownParams(input.town),
        tiles,
    };
}

export const cloneGeometryParams = (params: GeometryParams): GeometryParams => structuredClone(params);

// ============================================
// 🔍 РАЗБОР ВНЕШНЕГО JSON
// ============================================

export interface ParseGeometryParamsResult {
    readonly params: GeometryParams;
    /** Допустимые диагностические замечания для редактора. */
    readonly warnings: string[];
}

function rejectNormalized(path: string, input: unknown, normalized: unknown): void {
    if (configRecord(input) && configRecord(normalized)) {
        for (const [key, value] of Object.entries(input)) rejectNormalized(path + '.' + key, value, normalized[key]);
    } else if (input !== normalized && !Array.isArray(input)) {
        throw new Error(path + ': недопустимое значение ' + JSON.stringify(input));
    }
}

/** Принимает только полную актуальную схему и возвращает исходные значения. */
export function parseGeometryParams(raw: unknown): ParseGeometryParamsResult {
    const path = 'geometryParams';
    if (!configRecord(raw)) throw new Error(path + ': ожидался объект');
    const { tiles, ...rest } = raw;
    const { tiles: tileEntries, ...shape } = geometryPreset;
    validateConfigShape({ ...rest, tiles: tileEntries }, geometryPreset, path);
    if (!configRecord(tiles)) throw new Error(path + '.tiles: ожидался объект');
    const tileShape = { seed: '', noise: shape.noise, noiseByType: shape.noiseByType };
    for (const [id, override] of Object.entries(tiles)) {
        const tilePath = path + '.tiles.' + id;
        if (['__proto__', 'constructor', 'prototype'].includes(id)) throw new Error(tilePath + ': недопустимый ключ');
        validateConfigShape(override, tileShape, tilePath, true);
    }
    // Форма всех секций уже проверена. readNature уточняет тип пар и порядок границ.
    const params: GeometryParams = {
        ...rest as typeof shape,
        nature: readNature(rest.nature),
        tiles: tiles as GeometryParams['tiles'],
    };
    const normalized = resolveGeometryParams(params);
    rejectNormalized(path, { ...rest, nature: params.nature }, normalized);
    for (const [id, override] of Object.entries(params.tiles)) {
        rejectNormalized(path + '.tiles.' + id, override, normalized.tiles[id] ?? {});
    }
    return { params, warnings: [] };
}

// ============================================
// 📝 КАНОНИЧЕСКАЯ СЕРИАЛИЗАЦИЯ
// ============================================

function canonicalObject(
    params: GeometryParams,
    onlyTile?: string,
    includeWalls: boolean = onlyTile === undefined
): unknown {
    const tiles: Record<string, unknown> = Object.create(null);
    for (const tileId of Object.keys(params.tiles).sort()) {
        if (onlyTile !== undefined && tileId !== onlyTile) continue;
        const override = Object.prototype.hasOwnProperty.call(params.tiles, tileId) ? params.tiles[tileId] : undefined;
        if (!override) continue;
        tiles[tileId] = {
            ...(override.seed !== undefined ? { seed: override.seed } : {}),
            ...(override.noise ? { noise: override.noise } : {}),
            ...(override.noiseByType ? { noiseByType: override.noiseByType } : {}),
        };
    }

    return {
        shapes: params.shapes,
        tessellation: params.tessellation,
        noise: params.noise,
        noiseByType: params.noiseByType,
        plaza: params.plaza,
        junctionProps: params.junctionProps,
        roadCurbs: params.roadCurbs,
        ...(includeWalls ? { roadBollards: params.roadBollards } : {}),
        spots: params.spots,
        ...(includeWalls ? { nature: params.nature } : {}),
        mesh: params.mesh,
        // Стены, застройка и столбики строятся поверх бандла. Их параметры
        // входят в пресет, но не должны инвалидировать меш тайла.
        ...(includeWalls ? { walls: params.walls, town: params.town } : {}),
        tiles,
    };
}

/** Текст для geometryParams.json: стабильный порядок ключей, 2 пробела, перевод строки в конце */
export function serializeGeometryParams(params: GeometryParams): string {
    return JSON.stringify(canonicalObject(params), null, 2) + '\n';
}

// ============================================
// #️⃣ ХЭШ
// ============================================

function fnv1a(text: string): string {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
        h ^= text.charCodeAt(i);
        h = Math.imul(h, 16777619) >>> 0;
    }
    return h.toString(16).padStart(8, '0');
}

export interface HashGeometryParamsOptions {
    /**
     * Учитывать ли городские стены и застройку. По умолчанию — только для общего хэша (без id тайла):
     * хэш одного тайла от стен не зависит, потому что стены не влияют на его геометрию.
     * `false` нужен, чтобы пересчитывать геометрию тайлов только при правке того, что её меняет.
     */
    readonly includeWalls?: boolean;
}

/**
 * Хэш параметров для ключей кэша.
 * С `tileId` учитываются только настройки этого тайла: правка seed
 * одного тайла не сбрасывает кэш остальных.
 */
export function hashGeometryParams(
    params: GeometryParams,
    tileId?: string,
    options: HashGeometryParamsOptions = {}
): string {
    return fnv1a(JSON.stringify(canonicalObject(params, tileId, options.includeWalls), (_, value: unknown) =>
        configRecord(value) ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value
    ));
}

// ============================================
// 🎯 ПАРАМЕТРЫ ДЛЯ КОНКРЕТНОГО ТАЙЛА
// ============================================

export interface ResolvedTileParams {
    /** Зафиксированный seed тайла (если задан) */
    readonly seed?: string;
    /** Общие настройки шума с учётом tiles[tileId].noise */
    readonly noise: CommonNoiseSettings;
    /** Профили деформации конкретного тайла */
    readonly noiseByType: GeometryParams['noiseByType'];
}

/** Явное зерно отладки, переопределение шаблона, экземпляр и резерв для старых тайлов. */
export function resolveTileSeed(
    tile: { readonly id: string; readonly geometrySeed?: string },
    params?: GeometryParams,
    override?: string,
): string {
    return override?.trim() || params?.tiles[tile.id]?.seed || tile.geometrySeed || tile.id;
}

export function resolveTileParams(params: GeometryParams, tileId: string): ResolvedTileParams {
    const override = params.tiles[tileId];
    return {
        seed: override?.seed,
        noise: override?.noise ? { ...params.noise, ...override.noise } : params.noise,
        noiseByType: override?.noiseByType
            ? {
                city: { ...params.noiseByType.city, ...override.noiseByType.city },
                road: { ...params.noiseByType.road, ...override.noiseByType.road },
            }
            : params.noiseByType,
    };
}
