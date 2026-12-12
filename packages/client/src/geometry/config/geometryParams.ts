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
import { HALF } from '../tile/generators/sides';
import { configRange, configRecord, validateConfigShape } from '../../configValidation';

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

const numeric = 0;
const flag = false;
const label = '';

const geometryShape = {
  shapes: {
    city: { capDepth: numeric, roadArcDepth: numeric, diagBulge: numeric },
    monastery: { size: numeric, groundLevel: numeric, flattenStrength: numeric, flattenFade: numeric },
    road: {
      width: numeric,
      cornerRadius: numeric,
      cornerTension: numeric,
      endOverlap: numeric,
      entranceWidthRatio: numeric,
      entranceTaperLength: numeric,
    }
  },
  tessellation: {
    curveDensity: numeric,
    minCurveSegments: numeric,
    maxCurveSegments: numeric,
    lineDensity: numeric,
    citySampleSpacing: numeric,
    roadSampleSpacing: numeric,
    lineSubdivideThreshold: numeric,
    subdivideBoundaryEdges: flag,
    minRingPoints: numeric,
    maxRingPoints: numeric,
    minLinePoints: numeric,
  },
  noise: { useSeedOffset: flag, offsetX: numeric, offsetY: numeric },
  noiseByType: {
    city: { areaAmplitude: numeric, areaFrequency: numeric, fadeDistance: numeric },
    road: {
      lineAmplitude: numeric,
      lineFrequency: numeric,
      widthVariation: numeric,
      endpointLockLength: numeric,
      fadeDistance: numeric,
    }
  },
  plaza: { depth: numeric, cornerRadius: numeric, cornerRoundness: numeric, clusterTolerance: numeric },
  junctionProps: { enabled: flag, wellSizeRatio: numeric, signpostSizeRatio: numeric },
  roadCurbs: {
    enabled: flag,
    blockLengthRatio: numeric,
    widthRatio: numeric,
    heightRatio: numeric,
    gapRatio: numeric,
    lengthVariation: numeric,
    heightVariation: numeric,
  },
  roadBollards: { enabled: flag, heightRatio: numeric, endClearanceRatio: numeric },
  spots: { meepleRadius: numeric, centerBias: numeric, precision: numeric, roadSampleStep: numeric },
  nature: {
    enabled: flag,
    trees: { count: [numeric, numeric], scale: [numeric, numeric] },
    bushes: { count: [numeric, numeric], scale: [numeric, numeric] },
    rocks: { count: [numeric, numeric], scale: [numeric, numeric] },
    clearance: {
      road: numeric,
      city: numeric,
      monastery: numeric,
      tileEdge: numeric,
      meeple: numeric,
    }
  },
  mesh: {
    baseHeight: numeric,
    heights: { field: numeric, road: numeric, plaza: numeric, city: numeric },
    wallCreaseAngle: numeric,
    boundaryWalls: flag,
    terrain: {
      enabled: flag,
      seed: label,
      amplitude: numeric,
      frequency: numeric,
      octaves: numeric,
      lacunarity: numeric,
      gain: numeric,
      contrast: numeric,
      featureFade: numeric,
      gridStep: numeric,
      maxVertices: numeric,
    }
  },
  walls: {
    enabled: flag,
    innerRings: flag,
    wall: { width: numeric, height: numeric, sink: numeric, creaseAngle: numeric },
    tower: { radius: numeric, height: numeric, segments: numeric },
    gate: {
      width: numeric,
      height: numeric,
      archWidth: numeric,
      archHeight: numeric,
      archSegments: numeric,
      extraDepth: numeric,
      towerRadius: numeric,
      towerHeight: numeric,
    },
    merlon: {
      enabled: flag,
      width: numeric,
      gap: numeric,
      height: numeric,
      depth: numeric,
    }
  },
  town: {
    enabled: flag,
    seed: label,
    edgeInset: numeric,
    square: {
      minCityArea: numeric,
      fullSizeArea: numeric,
      minRadius: numeric,
      maxRadius: numeric,
      gap: numeric,
      approachRatio: numeric,
      approachMin: numeric,
      approachMax: numeric,
      passWidth: numeric,
    },
    streets: {
      blockSize: numeric,
      keepFraction: numeric,
      mainSmoothing: numeric,
      sideSmoothing: numeric,
      archRun: numeric,
      entranceMinSep: numeric,
      maxRays: numeric,
      raySep: numeric,
      wobble: numeric,
      mainWidth: numeric,
      sideWidth: numeric,
      minLength: numeric,
    },
    houses: {
      fill: numeric,
      scale: numeric,
      widthMin: numeric,
      widthMax: numeric,
      depthMin: numeric,
      depthMax: numeric,
      wallHeightMin: numeric,
      wallHeightMax: numeric,
      roofHeightMin: numeric,
      roofHeightMax: numeric,
      setback: numeric,
      gapMin: numeric,
      gapMax: numeric,
      yawJitter: numeric,
      apexJitter: numeric,
      roofOverhang: numeric,
      sink: numeric,
      squareRing: flag,
    },
    sdf: { texelsPerUnit: numeric, maxSize: numeric }
  }
} satisfies Omit<GeometryParams, 'tiles'>;

function configInteger(value: number, min: number, max: number, path: string): void {
    if (!Number.isSafeInteger(value)) throw new Error(path + ': ожидалось безопасное целое число');
    configRange(value, min, max, path);
}

function validateNumbers<T extends object>(
    section: T, path: string, rules: { [K in keyof T]?: readonly [number, number] },
): void {
    for (const [key, value] of Object.entries(section)) {
        if (typeof value !== 'number') continue;
        const [min, max] = rules[key as keyof T] ?? [0, Infinity];
        configRange(value, min, max, path + '.' + key);
    }
}

function validateNoiseByType(profile: GeometryParams['noiseByType'], path: string): void {
    validateNumbers(profile.city, path + '.city', { areaFrequency: [Number.MIN_VALUE, Infinity] });
    validateNumbers(profile.road, path + '.road', {
        lineFrequency: [Number.MIN_VALUE, Infinity], widthVariation: [0, HALF],
        endpointLockLength: [0, HALF], fadeDistance: [Number.MIN_VALUE, Infinity],
    });
}

/** Принимает полную конфигурацию и возвращает её без изменения значений. */
export function parseGeometryParams(raw: unknown): ParseGeometryParamsResult {
    const path = 'geometryParams';
    if (!configRecord(raw)) throw new Error(path + ': ожидался объект');
    const { tiles, ...rest } = raw;
    validateConfigShape(rest, geometryShape, path);
    if (!configRecord(tiles)) throw new Error(path + '.tiles: ожидался объект');
    const tileShape = { seed: label, noise: geometryShape.noise, noiseByType: geometryShape.noiseByType };
    const params = raw as unknown as GeometryParams;
    for (const [id, override] of Object.entries(params.tiles)) {
        const tilePath = path + '.tiles.' + id;
        if (['__proto__', 'constructor', 'prototype'].includes(id)) throw new Error(tilePath + ': недопустимый ключ');
        validateConfigShape(override, tileShape, tilePath, true);
        if (override.seed !== undefined && (!override.seed || override.seed !== override.seed.trim())) {
            throw new Error(tilePath + '.seed: ожидалось непустое зерно без крайних пробелов');
        }
        validateNoiseByType({
            city: { ...params.noiseByType.city, ...override.noiseByType?.city },
            road: { ...params.noiseByType.road, ...override.noiseByType?.road },
        }, tilePath + '.noiseByType');
    }

    const { shapes, tessellation, noiseByType, plaza, junctionProps, roadCurbs, roadBollards, nature, spots, mesh, walls, town } = params;
    const positive = [Number.MIN_VALUE, Infinity] as const;
    const fraction = [0, 1] as const;
    validateNumbers(shapes.city, path + '.shapes.city', { capDepth: [0, 2 * HALF], roadArcDepth: [0, 2 * HALF] });
    validateNumbers(shapes.monastery, path + '.shapes.monastery', { size: [Number.MIN_VALUE, 2 * HALF], flattenStrength: fraction });
    validateNumbers(shapes.road, path + '.shapes.road', {
        width: [Number.MIN_VALUE, 2 * HALF], endOverlap: [0, HALF], cornerTension: fraction,
        entranceWidthRatio: [Number.MIN_VALUE, 1],
    });
    validateNumbers(tessellation, path + '.tessellation', {
        curveDensity: [0.01, 100], lineDensity: [0.01, 100], citySampleSpacing: [0.1, Infinity], roadSampleSpacing: [0.1, Infinity],
    });
    // Ограничение рабочего бюджета: тесселяция выделяет массивы по числу вершин.
    const tessPath = path + '.tessellation';
    configInteger(tessellation.minCurveSegments, 1, 16384, tessPath + '.minCurveSegments');
    configInteger(tessellation.maxCurveSegments, tessellation.minCurveSegments, 16384, tessPath + '.maxCurveSegments');
    configInteger(tessellation.minRingPoints, 3, 16384, tessPath + '.minRingPoints');
    configInteger(tessellation.maxRingPoints, tessellation.minRingPoints, 16384, tessPath + '.maxRingPoints');
    configInteger(tessellation.minLinePoints, 2, 16384, tessPath + '.minLinePoints');

    validateNoiseByType(noiseByType, path + '.noiseByType');
    validateNumbers(plaza, path + '.plaza', { depth: positive, cornerRoundness: fraction });
    validateNumbers(junctionProps, path + '.junctionProps', { wellSizeRatio: positive, signpostSizeRatio: positive });
    validateNumbers(roadCurbs, path + '.roadCurbs', {
        blockLengthRatio: positive, widthRatio: positive, heightRatio: positive,
        lengthVariation: [0, 1 - Number.EPSILON], heightVariation: [0, 1 - Number.EPSILON],
    });
    validateNumbers(roadBollards, path + '.roadBollards', { heightRatio: positive });
    validateNumbers(spots, path + '.spots', { precision: [0.01, Infinity], roadSampleStep: [0.1, Infinity], centerBias: fraction });

    validateNumbers(nature.clearance, path + '.nature.clearance', {});
    for (const category of ['trees', 'bushes', 'rocks'] as const) {
        const base = path + '.nature.' + category;
        const { count, scale } = nature[category];
        configInteger(count[0], 0, Number.MAX_SAFE_INTEGER, base + '.count.0');
        configInteger(count[1], count[0], Number.MAX_SAFE_INTEGER, base + '.count.1');
        configRange(scale[0], Number.MIN_VALUE, Infinity, base + '.scale.0');
        configRange(scale[1], scale[0], Infinity, base + '.scale.1');
    }

    validateNumbers(mesh, path + '.mesh', { baseHeight: positive, wallCreaseAngle: [0, 180] });
    // Отметки поверхностей отсчитываются от верха базы и могут лежать ниже него.
    validateNumbers(mesh.terrain, path + '.mesh.terrain', {
        frequency: positive, lacunarity: positive, gain: fraction, contrast: positive, gridStep: [0.1, Infinity],
    });
    configInteger(mesh.terrain.octaves, 1, 6, path + '.mesh.terrain.octaves');
    configInteger(mesh.terrain.maxVertices, 3, 30000, path + '.mesh.terrain.maxVertices');

    validateNumbers(walls.wall, path + '.walls.wall', { width: positive, height: positive, creaseAngle: [0, 180] });
    validateNumbers(walls.tower, path + '.walls.tower', { radius: positive, height: positive });
    configInteger(walls.tower.segments, 3, 1024, path + '.walls.tower.segments');
    const gate = walls.gate;
    validateNumbers(gate, path + '.walls.gate', {
        width: [gate.archWidth + 2 * gate.towerRadius + 1, Infinity],
        height: positive, archWidth: positive, archHeight: [gate.archWidth / 2, gate.height],
        towerRadius: positive, towerHeight: positive,
    });
    configInteger(gate.archSegments, 2, 1024, path + '.walls.gate.archSegments');
    validateNumbers(walls.merlon, path + '.walls.merlon', { width: positive, height: positive, depth: positive });

    validateNumbers(town, path + '.town', {});
    validateNumbers(town.square, path + '.town.square', {
        fullSizeArea: [town.square.minCityArea, Infinity], maxRadius: [town.square.minRadius, Infinity],
        approachMax: [town.square.approachMin, Infinity], passWidth: positive,
    });
    validateNumbers(town.streets, path + '.town.streets', {
        blockSize: [1, Infinity], keepFraction: fraction, mainWidth: positive, sideWidth: positive,
    });
    configInteger(town.streets.maxRays, 0, Number.MAX_SAFE_INTEGER, path + '.town.streets.maxRays');
    validateNumbers(town.houses, path + '.town.houses', {
        fill: fraction, scale: positive, widthMin: positive, widthMax: [town.houses.widthMin, Infinity],
        depthMin: positive, depthMax: [town.houses.depthMin, Infinity],
        wallHeightMin: positive, wallHeightMax: [town.houses.wallHeightMin, Infinity],
        roofHeightMin: positive, roofHeightMax: [town.houses.roofHeightMin, Infinity],
        gapMax: [town.houses.gapMin, Infinity],
    });
    configRange(town.sdf.texelsPerUnit, ...positive, path + '.town.sdf.texelsPerUnit');
    configInteger(town.sdf.maxSize, 1, 4096, path + '.town.sdf.maxSize');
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
