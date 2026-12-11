// packages/client/src/geometry/config/geometryParams.ts
// ============================================
// 🎛 ЕДИНЫЙ НАБОР ПАРАМЕТРОВ ГЕОМЕТРИИ
// ============================================
// Всё, что влияет на форму тайлов, собрано в один объект и хранится
// в geometryParams.json. Песочница редактирует его и сохраняет обратно.
//
//   {
//     version, shapes, tessellation, noise,
//     noiseByType: { city?, road? },   ← свои настройки шума для типа фичи
//     plaza, junctionProps, roadCurbs (без фасок), roadBollards, spots, nature, mesh,
//     walls,                                        ← городские стены (не влияют на геометрию тайлов)
//     town,                                         ← застройка городов: площадь, улицы, дома (тоже не влияет)
//     tiles: { "<tileId>": { seed?, noise? } }      ← настройки конкретного тайла
//   }
//
// Общие параметры выборки и профили деформации разделены. Профиль тайла
// переопределяет профиль секции, старые значения переносятся при чтении JSON.
//
// Модуль проверяет полную секцию nature из JSON, работает без React и three:
//   • parseGeometryParams — толерантный разбор с понятными предупреждениями
//   • serializeGeometryParams — канонический текст (стабильный порядок ключей)
//   • hashGeometryParams — хэш для ключей кэша (можно по одному тайлу)
//   • resolveTileParams — что реально применяется к тайлу с данным id
//
// 🏗 `shapes` — параметры форм городов, монастырей и дорог (раньше константы
//    CITY_PARAMS / ROAD_PARAMS в генераторах). Старая секция
//    `generation` (roadWidth, roadEndOverlap) при чтении молча переносится в
//    shapes.road.width / shapes.road.endOverlap.
// ============================================
import {
    resolveShapeParams,
    DEFAULT_SHAPE_PARAMS,
    type ShapeParams,
    type ShapeParamsInput,
} from '../tile/generators/shapeParams';
import { DEFAULT_JUNCTION_PROPS, type JunctionProps } from '../tile/roads/junctionPlacement';
import { DEFAULT_PLAZA_PARAMS, resolvePlazaParams, type PlazaParams } from '../tile/roads/plaza';
import {
    DEFAULT_SPOT_PARAMS,
    SHIELD_ANCHORS,
    resolveSpotParams,
    type ShieldAnchor,
    type SpotParams,
} from '../tile/spots';
import {
    CITY_NOISE_PARAMS,
    NOISE_PARAMS,
    ROAD_NOISE_PARAMS,
    resolveCityNoise,
    resolveCommonNoise,
    resolveRoadNoise,
    type CommonNoiseSettings,
    type NoiseByType,
    type NoiseFeatureType,
} from '../tile/geometryPostProcessor';
import {
    DEFAULT_TESSELLATION_PARAMS,
    resolveTessellationParams,
    type TessellationParams,
} from '../tile/tessellate';
import {
    DEFAULT_MESH_PARAMS,
    resolveMeshParams,
    type MeshParams,
    type MeshParamsInput,
} from '../tile/tileMesh';
import {
    DEFAULT_WALL_PARAMS,
    resolveWallParams,
    type WallParams,
    type WallParamsInput,
} from '../city/walls/wallParams';
import {
    DEFAULT_TOWN_PARAMS,
    resolveTownParams,
    type TownParams,
    type TownParamsInput,
} from '../city/town/townParams';
import {
    DEFAULT_ROAD_CURBS, DEFAULT_ROAD_BOLLARDS, ROAD_CURB_LIMITS, ROAD_BOLLARD_LIMITS,
    resolveRoadDetails, type RoadCurbParams, type RoadBollardParams,
} from '../tile/roads/curbParams';
import type { NatureCategory, NatureParams } from '../tile/naturePlacement';
import geometryPreset from './geometryParams.json';

export const GEOMETRY_PARAMS_VERSION = 1;

// ============================================
// 📦 ТИПЫ
// ============================================

/** Настройки конкретного тайла (ключ — id тайла) */
export interface TileParamOverride {
    /** Seed шума вместо id тайла: «этот тайл вышел некрасивым — берём другой seed» */
    seed?: string;
    /** Куда поставить щит: угол тайла (NW, NE, SE, SW) или середина стороны (N, E, S, W). Без этого — автоматически */
    shieldAnchor?: ShieldAnchor;
    /** Свои настройки шума поверх общих */
    noise?: Partial<CommonNoiseSettings>;
    noiseByType?: NoiseByType;
}

export interface GeometryParams {
    version: typeof GEOMETRY_PARAMS_VERSION;
    /** Формы городов, монастырей и дорог */
    shapes: ShapeParams;
    tessellation: TessellationParams;
    noise: CommonNoiseSettings;
    noiseByType: NoiseByType;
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
    version?: number;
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

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/** Проверяет полную секцию перед применением пресета, сохраняя исходные значения. */
function readNature(input: unknown): NatureParams {
    if (!isRecord(input)) throw new Error('nature: ожидался объект.');
    if (typeof input.enabled !== 'boolean') throw new Error('nature.enabled: ожидалось true или false.');
    const clearance = input.clearance;
    if (!isRecord(clearance)) throw new Error('nature.clearance: ожидался объект.');
    const gap = (key: keyof NatureParams['clearance']) => {
        const value = clearance[key];
        if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
            throw new Error(`nature.clearance.${key}: ожидалось конечное неотрицательное число.`);
        }
        return value;
    };
    const distribution = (category: NatureCategory): NatureParams[NatureCategory] => {
        const value = input[category];
        if (!isRecord(value)) throw new Error(`nature.${category}: ожидался объект.`);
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

// Старые пресеты без секции nature используют целую штатную секцию из JSON.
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
    const noiseByType = normalizeNoiseByType(input.noiseByType);

    const tiles: Record<string, TileParamOverride> = {};
    for (const tileId of Object.keys(input.tiles ?? {}).sort()) {
        const raw = input.tiles![tileId];
        const seed = typeof raw?.seed === 'string' && raw.seed.trim() ? raw.seed.trim() : undefined;
        const tileNoise = normalizeNoisePartial(raw?.noise, resolveCommonNoise(raw?.noise));
        const tileNoiseByType = normalizeNoiseByType(raw?.noiseByType);
        const shieldAnchor = SHIELD_ANCHORS.includes(raw?.shieldAnchor as ShieldAnchor)
            ? (raw!.shieldAnchor as ShieldAnchor)
            : undefined;
        if (seed === undefined && tileNoise === undefined && shieldAnchor === undefined && !Object.keys(tileNoiseByType).length) continue;
        tiles[tileId] = {
            ...(seed !== undefined ? { seed } : {}),
            ...(shieldAnchor !== undefined ? { shieldAnchor } : {}),
            ...(tileNoise ? { noise: tileNoise } : {}),
            ...(Object.keys(tileNoiseByType).length ? { noiseByType: tileNoiseByType } : {}),
        };
    }

    return {
        version: GEOMETRY_PARAMS_VERSION,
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

export const DEFAULT_GEOMETRY_PARAMS: Readonly<GeometryParams> = resolveGeometryParams();

export const cloneGeometryParams = (params: GeometryParams): GeometryParams => structuredClone(params);

// ============================================
// 🔍 РАЗБОР ВНЕШНЕГО JSON
// ============================================

export interface ParseGeometryParamsResult {
    readonly params: GeometryParams;
    /** Что в файле не так: неизвестные ключи, неверные типы, значения вне диапазона */
    readonly warnings: string[];
}

const LEGACY_RENDER_PARAMS = new Set([
    'mesh.colors', 'mesh.terrain.heightTint', 'mesh.terrain.foundationFade', 'walls.colors', 'town.colors',
    'roadCurbs.bevelRatio',
    'mesh.heights.monastery', 'shapes.monastery.halfExtent', 'shapes.monastery.cornerRadius',
    'shapes.monastery.footprintPaddingX', 'shapes.monastery.footprintPaddingZ',
]);

// Удалённые режимы пропускаем при чтении старых пресетов. Общие ключи
// городского шума собираются отдельно перед разрешением профилей.
const LEGACY_NOISE_KEYS = new Set([
    'alignNormals', 'straightMultiplier', 'straightFrequencyMultiplier', 'straightFadeMultiplier',
    'cornerMultiplier', 'deadEndMultiplier', 'cityApproachMultiplier', 'monasteryApproachMultiplier',
    'junctionMultiplier', 'minTurnRadius', 'bendScale',
    'octaves', 'lacunarity', 'gain', 'normalWindow', 'smoothIterations', 'smoothStrength',
    'minPointDistance', 'boundaryEpsilon', 'edgeFadeCurve', 'clampToTile', 'clampMargin',
]);
const LEGACY_CITY_NOISE = {
    areaAmplitude: CITY_NOISE_PARAMS.areaAmplitude, areaFrequency: CITY_NOISE_PARAMS.areaFrequency,
    edgeFadeDistance: CITY_NOISE_PARAMS.fadeDistance,
};

/** Оставляет у секции только известные ключи нужного типа, остальное — в предупреждения */
function sanitizeSection(
    path: string,
    input: unknown,
    defaults: object,
    warnings: string[]
): Record<string, unknown> | undefined {
    if (input === undefined) return undefined;
    if (!isRecord(input)) {
        warnings.push(`${path}: ожидался объект, секция пропущена`);
        return undefined;
    }

    const defaultsRecord = defaults as Record<string, unknown>;
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(input)) {
        if (LEGACY_RENDER_PARAMS.has(`${path}.${key}`)) continue;
        if (path === 'town.streets' && (key === 'farRoads' || key === 'farCover')) continue;
        if ((path === 'noise' || path.includes('.noise') || path.startsWith('noiseByType.')) && LEGACY_NOISE_KEYS.has(key)) continue;
        if (path.endsWith('.road') && path.includes('noiseByType') && (key in NOISE_PARAMS || key in LEGACY_CITY_NOISE)) continue;
        if (path.endsWith('.city') && path.includes('noiseByType') && (key in NOISE_PARAMS || (key in ROAD_NOISE_PARAMS && key !== 'fadeDistance'))) continue;
        if (!(key in defaultsRecord)) {
            warnings.push(`${path}.${key}: неизвестный параметр, проигнорирован`);
            continue;
        }
        const expected = defaultsRecord[key];
        if (isRecord(expected)) {
            const nested = sanitizeSection(`${path}.${key}`, value, expected, warnings);
            if (nested) result[key] = nested;
            continue;
        }
        if (typeof value !== typeof expected || (typeof value === 'number' && !Number.isFinite(value))) {
            warnings.push(`${path}.${key}: ожидался ${typeof expected}, получено ${JSON.stringify(value)}`);
            continue;
        }
        result[key] = value;
    }
    return result;
}

function readNoise(path: string, raw: unknown, profiles: unknown, warnings: string[], oldCityProfile?: Record<string, unknown>) {
    const legacy = sanitizeSection(`${path}noise`, raw, { ...NOISE_PARAMS, ...ROAD_NOISE_PARAMS, ...LEGACY_CITY_NOISE }, warnings);
    const common = normalizeNoisePartial(legacy, resolveCommonNoise(legacy));
    reportClamped(`${path}noise`, legacy, common, warnings);
    const typedPath = `${path}noiseByType`;
    const typed = isRecord(profiles) ? profiles : {};
    if (profiles !== undefined && !isRecord(profiles)) warnings.push(`${typedPath}: ожидался объект, секция пропущена`);
    for (const key of Object.keys(typed)) {
        if (key !== 'city' && key !== 'road' && key !== 'monastery') warnings.push(`${typedPath}.${key}: неизвестный тип фичи, проигнорирован`);
    }
    const city = sanitizeSection(`${typedPath}.city`, typed.city, { ...CITY_NOISE_PARAMS, ...LEGACY_CITY_NOISE }, warnings);
    const road = sanitizeSection(`${typedPath}.road`, typed.road, ROAD_NOISE_PARAMS, warnings);
    const asNumber = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : undefined;
    // В старой схеме профиль города действовал поверх общих настроек
    // тайла. Подавляем только перекрытые старые значения, а явно заданный
    // новый профиль тайла имеет приоритет.
    const areaAmplitude = asNumber(city?.areaAmplitude) ??
        (asNumber(oldCityProfile?.areaAmplitude) === undefined ? asNumber(legacy?.areaAmplitude) : undefined);
    const areaFrequency = asNumber(city?.areaFrequency) ??
        (asNumber(oldCityProfile?.areaFrequency) === undefined ? asNumber(legacy?.areaFrequency) : undefined);
    const fadeDistance = asNumber(city?.fadeDistance ?? city?.edgeFadeDistance) ??
        (asNumber(oldCityProfile?.fadeDistance ?? oldCityProfile?.edgeFadeDistance) === undefined ? asNumber(legacy?.edgeFadeDistance) : undefined);
    const cityInput = { areaAmplitude, areaFrequency, fadeDistance };
    const roadInput = { ...legacy, ...road };
    const noiseByType: NoiseByType = {
        city: normalizeNoisePartial(cityInput, resolveCityNoise(cityInput)),
        road: normalizeNoisePartial(roadInput, resolveRoadNoise(roadInput)),
    };
    reportClamped(`${typedPath}.city`, cityInput, noiseByType.city, warnings);
    reportClamped(`${typedPath}.road`, roadInput, noiseByType.road, warnings);
    return { noise: common, noiseByType };
}

/** Сообщает о числах, которые resolve* привёл к допустимому диапазону */
function reportClamped(path: string, input: unknown, output: unknown, warnings: string[]): void {
    if (typeof input === 'number' && typeof output === 'number') {
        if (Math.abs(input - output) > 1e-9) warnings.push(`${path}: значение ${input} приведено к ${output}`);
        return;
    }
    if (isRecord(input) && isRecord(output)) {
        for (const key of Object.keys(input)) reportClamped(`${path}.${key}`, input[key], output[key], warnings);
    }
}

/** Разбирает произвольные данные (например, содержимое JSON) в полный набор параметров */
export function parseGeometryParams(raw: unknown): ParseGeometryParamsResult {
    const warnings: string[] = [];

    if (!isRecord(raw)) {
        warnings.push('Корень должен быть объектом, используются значения по умолчанию');
        return { params: resolveGeometryParams(), warnings };
    }

    if (raw.version !== GEOMETRY_PARAMS_VERSION) {
        warnings.push(
            `version: ожидалась ${GEOMETRY_PARAMS_VERSION}, в файле ${JSON.stringify(raw.version)}`
        );
    }

    const topLevel = new Set([
        'version', 'shapes', 'generation', 'tessellation', 'noise', 'noiseByType', 'plaza', 'junctionProps', 'roadCurbs', 'roadBollards', 'nature', 'spots', 'mesh', 'walls', 'town', 'tiles',
    ]);
    for (const key of Object.keys(raw)) {
        if (!topLevel.has(key)) warnings.push(`${key}: неизвестная секция, проигнорирована`);
    }

    const input: GeometryParamsInput = {
        shapes: sanitizeSection('shapes', raw.shapes, DEFAULT_SHAPE_PARAMS, warnings) as GeometryParamsInput['shapes'],
        tessellation: sanitizeSection('tessellation', raw.tessellation, DEFAULT_TESSELLATION_PARAMS, warnings) as
            GeometryParamsInput['tessellation'],
        ...readNoise('', raw.noise, raw.noiseByType, warnings),
        junctionProps: sanitizeSection('junctionProps', raw.junctionProps, DEFAULT_JUNCTION_PROPS, warnings),
        roadCurbs: sanitizeSection('roadCurbs', raw.roadCurbs, DEFAULT_ROAD_CURBS, warnings),
        nature: 'nature' in raw ? readNature(raw.nature) : undefined,
        roadBollards: sanitizeSection('roadBollards', raw.roadBollards, DEFAULT_ROAD_BOLLARDS, warnings),
        plaza: sanitizeSection('plaza', raw.plaza, DEFAULT_PLAZA_PARAMS, warnings) as GeometryParamsInput['plaza'],
        spots: sanitizeSection('spots', raw.spots, DEFAULT_SPOT_PARAMS, warnings) as GeometryParamsInput['spots'],
        mesh: sanitizeSection('mesh', raw.mesh, DEFAULT_MESH_PARAMS, warnings) as GeometryParamsInput['mesh'],
        walls: sanitizeSection('walls', raw.walls, DEFAULT_WALL_PARAMS, warnings) as GeometryParamsInput['walls'],
        town: sanitizeSection('town', raw.town, DEFAULT_TOWN_PARAMS, warnings) as GeometryParamsInput['town'],
    };

    // В сохранённых настройках до появления GLB-метаданных размер
    // задавался половиной стороны. Явное новое значение имеет приоритет.
    const oldMonastery = isRecord(raw.shapes) && isRecord(raw.shapes.monastery) ? raw.shapes.monastery : undefined;
    if (input.shapes?.monastery?.size === undefined && oldMonastery?.halfExtent !== undefined) {
        const half = oldMonastery.halfExtent;
        if (typeof half === 'number' && Number.isFinite(half)) {
            input.shapes = { ...input.shapes, monastery: { ...input.shapes?.monastery, size: 2 * half } };
        } else {
            warnings.push('shapes.monastery.halfExtent: ожидалось число для пересчёта размера');
        }
    }

    // Старая секция generation: roadWidth и roadEndOverlap переехали в shapes.road, overwrite удалён
    if (raw.generation !== undefined) {
        if (!isRecord(raw.generation)) {
            warnings.push('generation: ожидался объект, секция пропущена');
        } else {
            const legacy: Record<string, string> = { roadWidth: 'width', roadEndOverlap: 'endOverlap' };
            for (const [key, value] of Object.entries(raw.generation)) {
                if (key === 'overwrite') continue;
                const target = legacy[key];
                if (!target) {
                    warnings.push(`generation.${key}: неизвестный параметр, проигнорирован`);
                } else if (typeof value === 'number' && Number.isFinite(value)) {
                    // Значение из новой секции shapes.road важнее перенесённого
                    const shapes: ShapeParamsInput = input.shapes ?? {};
                    const road: Record<string, number> = { ...(shapes.road as Record<string, number> | undefined) };
                    if (road[target] === undefined) road[target] = value;
                    input.shapes = { ...shapes, road };
                } else {
                    warnings.push(`generation.${key}: ожидалось число, получено ${JSON.stringify(value)}`);
                }
            }
        }
    }

    // Настройки конкретных тайлов
    if (raw.tiles !== undefined) {
        if (!isRecord(raw.tiles)) {
            warnings.push('tiles: ожидался объект, секция пропущена');
        } else {
            const oldCityProfile = isRecord(raw.noiseByType) && isRecord(raw.noiseByType.city) ? raw.noiseByType.city : undefined;
            const tiles: Record<string, TileParamOverride> = {};
            for (const [tileId, value] of Object.entries(raw.tiles)) {
                if (!isRecord(value)) {
                    warnings.push(`tiles.${tileId}: ожидался объект, пропущено`);
                    continue;
                }
                for (const key of Object.keys(value)) {
                    if (key !== 'seed' && key !== 'noise' && key !== 'noiseByType' && key !== 'shieldAnchor') {
                        warnings.push(`tiles.${tileId}.${key}: неизвестный параметр, проигнорирован`);
                    }
                }
                if (value.shieldAnchor !== undefined && !SHIELD_ANCHORS.includes(value.shieldAnchor as ShieldAnchor)) {
                    warnings.push(
                        `tiles.${tileId}.shieldAnchor: допустимо ${SHIELD_ANCHORS.join(' | ')}, получено ${JSON.stringify(value.shieldAnchor)}`
                    );
                }
                if (value.seed !== undefined && typeof value.seed !== 'string') {
                    warnings.push(`tiles.${tileId}.seed: ожидалась строка`);
                }
                tiles[tileId] = {
                    seed: typeof value.seed === 'string' ? value.seed : undefined,
                    shieldAnchor: value.shieldAnchor as ShieldAnchor | undefined,
                    ...readNoise(`tiles.${tileId}.`, value.noise, value.noiseByType, warnings, oldCityProfile),
                };
            }
            input.tiles = tiles;
        }
    }

    const params = resolveGeometryParams(input);

    // Значения, которые пришлось обрезать до допустимых
    reportClamped('shapes', input.shapes, params.shapes, warnings);
    reportClamped('tessellation', input.tessellation, params.tessellation, warnings);
    reportClamped('noise', input.noise, params.noise, warnings);
    reportClamped('junctionProps', input.junctionProps, params.junctionProps, warnings);
    reportClamped('roadCurbs', input.roadCurbs, params.roadCurbs, warnings);
    reportClamped('roadBollards', input.roadBollards, params.roadBollards, warnings);
    reportClamped('plaza', input.plaza, params.plaza, warnings);
    reportClamped('spots', input.spots, params.spots, warnings);
    reportClamped('mesh', input.mesh, params.mesh, warnings);
    reportClamped('walls', input.walls, params.walls, warnings);
    reportClamped('town', input.town, params.town, warnings);
    for (const type of NOISE_FEATURE_TYPES) {
        reportClamped(`noiseByType.${type}`, input.noiseByType?.[type], params.noiseByType[type], warnings);
    }
    for (const [tileId, override] of Object.entries(input.tiles ?? {})) {
        reportClamped(`tiles.${tileId}.noise`, override.noise, params.tiles[tileId]?.noise, warnings);
    }

    return { params, warnings };
}

// ============================================
// 📝 КАНОНИЧЕСКАЯ СЕРИАЛИЗАЦИЯ
// ============================================

function canonicalObject(
    params: GeometryParams,
    onlyTile?: string,
    includeWalls: boolean = onlyTile === undefined
): unknown {
    const tiles: Record<string, unknown> = {};
    for (const tileId of Object.keys(params.tiles).sort()) {
        if (onlyTile !== undefined && tileId !== onlyTile) continue;
        const override = params.tiles[tileId];
        tiles[tileId] = {
            ...(override.seed !== undefined ? { seed: override.seed } : {}),
            ...(override.shieldAnchor !== undefined ? { shieldAnchor: override.shieldAnchor } : {}),
            ...(override.noise ? { noise: override.noise } : {}),
            ...(override.noiseByType ? { noiseByType: override.noiseByType } : {}),
        };
    }

    return {
        version: params.version,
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
    return fnv1a(JSON.stringify(canonicalObject(params, tileId ?? undefined, options.includeWalls)));
}

// ============================================
// 🎯 ПАРАМЕТРЫ ДЛЯ КОНКРЕТНОГО ТАЙЛА
// ============================================

export interface ResolvedTileParams {
    /** Зафиксированный seed тайла (если задан) */
    readonly seed?: string;
    /** Заданная привязка щита (если задана) */
    readonly shieldAnchor?: ShieldAnchor;
    /** Общие настройки шума с учётом tiles[tileId].noise */
    readonly noise: CommonNoiseSettings;
    /** Профили деформации конкретного тайла */
    readonly noiseByType: NoiseByType;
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
        shieldAnchor: override?.shieldAnchor,
        noise: override?.noise ? { ...params.noise, ...override.noise } : params.noise,
        noiseByType: override?.noiseByType
            ? {
                city: { ...params.noiseByType.city, ...override.noiseByType.city },
                road: { ...params.noiseByType.road, ...override.noiseByType.road },
            }
            : params.noiseByType,
    };
}
