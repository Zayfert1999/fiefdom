/** Контракт, проверка и сериализация порогов площадей и общей конфигурации геометрии игры и песочницы. */
import type { ShapeParams } from '../tile/generators/shapeParams';
import type { JunctionProps } from '../tile/roads/junctionPlacement';
import type { JunctionParams } from '../tile/roads/junction';
import type { SpotParams } from '../tile/spots';
import type { CommonNoiseSettings, CityNoiseSettings, RoadDeformationSettings } from '../tile/geometryPostProcessor';
import type { TessellationParams } from '../tile/tessellate';
import type { MeshParams } from '../tile/tileMesh';
import type { WallParams } from '../city/walls/wallParams';
import type { TownParams } from '../city/town/townParams';
import type { RoadCurbParams, RoadBollardParams } from '../tile/roads/curbParams';
import type { NatureParams } from '../tile/naturePlacement';
import type { DecorSizes } from '../tile/decorBounds';
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import { HALF } from '../tile/generators/sides';
import { configRange, configRecord, validateConfigShape } from '../../configValidation';
import defaultGeometryParams from './geometryParams.json';

export interface GeometryParams {
    /** Формы городов, монастырей и дорог */
    shapes: ShapeParams;
    tessellation: TessellationParams;
    noise: CommonNoiseSettings;
    noiseByType: { city: CityNoiseSettings; road: RoadDeformationSettings };
    junction: JunctionParams;
    junctionProps: JunctionProps;
    decor: DecorSizes;
    roadCurbs: RoadCurbParams;
    roadBollards: RoadBollardParams;
    nature: NatureParams;
    garden: ShapeParams['monastery'];
    spots: SpotParams;
    mesh: MeshParams;
    /** Городские стены: башни, ворота, зубцы. В хэш бандлов тайлов не входят */
    walls: WallParams;
    /** Застройка городов: площадь, улицы, дома. В хэш бандлов тайлов не входит */
    town: TownParams;
}

export const cloneGeometryParams = (params: GeometryParams): GeometryParams => structuredClone(params);

// 🔍 РАЗБОР ВНЕШНЕГО JSON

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
    monastery: { scale: numeric, groundLevel: numeric, flattenStrength: numeric, flattenFade: numeric },
    road: {
      width: numeric,
      cornerRadius: numeric,
      cornerTension: numeric,
      endOverlap: numeric,
      entranceWidthRatio: numeric,
      entranceTaperLength: numeric,
    }
  },
  garden: { scale: numeric, groundLevel: numeric, flattenStrength: numeric, flattenFade: numeric },
  tessellation: {
    curveDensity: numeric,
    minCurveSegments: numeric,
    maxCurveSegments: numeric,
    citySampleSpacing: numeric,
    roadSampleSpacing: numeric,
    maxRingPoints: numeric,
  },
  noise: { useSeedOffset: flag, offsetX: numeric, offsetY: numeric },
  noiseByType: {
    city: { areaAmplitude: numeric, areaFrequency: numeric, fadeDistance: numeric },
    road: {
      noiseAmplitude: numeric,
      noiseFrequency: numeric,
      deformationAmplitude: numeric,
      endpointLockLength: numeric,
    }
  },
  junction: { depth: numeric, cornerRadius: numeric },
  junctionProps: { enabled: flag },
  decor: { wellDiameter: numeric, fountainDiameter: numeric, signpostWidth: numeric },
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
  spots: { meepleRadius: numeric, shieldClearance: numeric, centerBias: numeric, precision: numeric, roadSampleStep: numeric },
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
    heights: { field: numeric, road: numeric, city: numeric },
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
    centerProps: { wellMinRadius: numeric, fountainMinRadius: numeric },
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
} satisfies GeometryParams;

function configInteger(value: number, min: number, max: number, path: string): void {
    if (!Number.isSafeInteger(value)) throw new Error(path + ': ожидалось безопасное целое число');
    configRange(value, min, max, path);
}

function configSeed(value: string, path: string): void {
    if (!value || value !== value.trim()) throw new Error(path + ': ожидалось непустое зерно без крайних пробелов');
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
        noiseFrequency: [Number.MIN_VALUE, Infinity],
        endpointLockLength: [0, HALF],
    });
}

function migrateModelScale(section: Record<string, unknown>): Record<string, unknown> {
    if ('scale' in section || typeof section.size !== 'number') return section;
    const { size, ...rest } = section;
    return { ...rest, scale: size / TILE_SIZE };
}

/** Проверяет пресет, включая перенос устаревших настроек. */
export function parseGeometryParams(raw: unknown): ParseGeometryParamsResult {
    const path = 'geometryParams';
    // Старые пресеты брали параметры посадки сада из настроек монастыря.
    let normalized = raw;
    if (configRecord(raw) && configRecord(raw.shapes) && configRecord(raw.shapes.monastery) && configRecord(raw.garden)) {
        const monastery = migrateModelScale(raw.shapes.monastery);
        const garden = migrateModelScale(raw.garden);
        const { groundLevel, flattenStrength, flattenFade } = monastery;
        const inheritsGround = Object.keys(garden).length === 1 && 'scale' in garden;
        if (monastery !== raw.shapes.monastery || garden !== raw.garden || inheritsGround) {
            normalized = {
                ...raw, shapes: { ...raw.shapes, monastery },
                garden: inheritsGround ? { groundLevel, flattenStrength, flattenFade, ...garden } : garden,
            };
        }
    }
    // У старых пресетов формы городов теперь определяет каталог тайлов.
    if (configRecord(normalized) && configRecord(normalized.shapes) && configRecord(normalized.shapes.city)) {
        const shapes = Object.fromEntries(Object.entries(normalized.shapes).filter(([key]) => key !== 'city'));
        normalized = { ...normalized, shapes };
    }
    if (configRecord(normalized) && configRecord(normalized.plaza) && !('junction' in normalized)) {
        // Пресеты до перехода на общие поперечники сохраняют глубину и радиус.
        const { plaza, ...rest } = normalized;
        const { depth, cornerRadius } = plaza;
        normalized = { ...rest, junction: { depth, cornerRadius } };
        if (configRecord(rest.mesh) && configRecord(rest.mesh.heights)) {
            const { plaza: oldHeight, ...heights } = rest.mesh.heights;
            if (oldHeight !== undefined) normalized = { ...rest, junction: { depth, cornerRadius }, mesh: { ...rest.mesh, heights } };
        }
    }
    if (configRecord(normalized) && configRecord(normalized.noiseByType) && configRecord(normalized.noiseByType.road)) {
        const { noiseByType } = normalized;
        const road = noiseByType.road;
        if (configRecord(road) && typeof road.lineAmplitude === 'number' && !('deformationAmplitude' in road)) {
            const { lineAmplitude, lineFrequency, endpointLockLength } = road;
            const deformationAmplitude = lineAmplitude / 2;
            normalized = { ...normalized, noiseByType: { ...noiseByType, road: {
                deformationAmplitude,
                noiseAmplitude: 0.15 * deformationAmplitude,
                noiseFrequency: lineFrequency,
                endpointLockLength,
            } } };
        }
    }
    if (configRecord(normalized) && !('decor' in normalized) && configRecord(normalized.junctionProps) &&
        configRecord(normalized.shapes) && configRecord(normalized.shapes.road)) {
        const { wellSizeRatio, signpostSizeRatio, ...junctionProps } = normalized.junctionProps;
        const { width } = normalized.shapes.road;
        if (typeof wellSizeRatio === 'number' && wellSizeRatio > 0 && typeof signpostSizeRatio === 'number' &&
            typeof width === 'number') {
            // Штатный колодец наследует городской размер. Пользовательский размер
            // пересчитывается по ширине дороги старого пресета и становится общим.
            const decor = {
                wellDiameter: wellSizeRatio === 0.9 ? 0.06 : wellSizeRatio * width / TILE_SIZE,
                fountainDiameter: 0.12,
                signpostWidth: signpostSizeRatio * width / TILE_SIZE,
            };
            normalized = { ...normalized, junctionProps, decor };
        }
    }

    if (configRecord(normalized) && configRecord(normalized.spots) && !('shieldClearance' in normalized.spots)) {
        normalized = { ...normalized, spots: { ...normalized.spots, shieldClearance: defaultGeometryParams.spots.shieldClearance } };
    }

    validateConfigShape(normalized, geometryShape, path);
    const params = normalized as GeometryParams;
    const { shapes, tessellation, noiseByType, junction, decor, roadCurbs, roadBollards, nature, spots, mesh, walls, town } = params;
    const positive = [Number.MIN_VALUE, Infinity] as const;
    const fraction = [0, 1] as const;
    validateNumbers(shapes.monastery, path + '.shapes.monastery', {
        scale: [Number.MIN_VALUE, 1], groundLevel: fraction, flattenStrength: fraction,
    });
    validateNumbers(shapes.road, path + '.shapes.road', {
        width: [0.1, HALF], endOverlap: [0, HALF],
        cornerRadius: [Number.MIN_VALUE, HALF - 0.1], cornerTension: [0.01, 0.99],
        entranceWidthRatio: [Number.MIN_VALUE, 1],
    });
    validateNumbers(tessellation, path + '.tessellation', {
        curveDensity: [0.01, 100], citySampleSpacing: [0.1, Infinity], roadSampleSpacing: [0.1, Infinity],
    });
    // Ограничение рабочего бюджета: тесселяция выделяет массивы по числу вершин.
    const tessPath = path + '.tessellation';
    configInteger(tessellation.minCurveSegments, 1, 16384, tessPath + '.minCurveSegments');
    configInteger(tessellation.maxCurveSegments, tessellation.minCurveSegments, 16384, tessPath + '.maxCurveSegments');
    configInteger(tessellation.maxRingPoints, 3, 16384, tessPath + '.maxRingPoints');

    validateNoiseByType(noiseByType, path + '.noiseByType');
    validateNumbers(junction, path + '.junction', { depth: positive });
    validateNumbers(decor, path + '.decor', { wellDiameter: positive, fountainDiameter: positive, signpostWidth: positive });
    validateNumbers(roadCurbs, path + '.roadCurbs', {
        // Массив камней выделяется пропорционально длине контура / длине блока.
        blockLengthRatio: [0.1 / shapes.road.width, Infinity], widthRatio: positive, heightRatio: positive,
        lengthVariation: [0, 1 - Number.EPSILON], heightVariation: [0, 1 - Number.EPSILON],
    });
    validateNumbers(roadBollards, path + '.roadBollards', { heightRatio: positive });
    validateNumbers(spots, path + '.spots', { precision: [0.01, Infinity], roadSampleStep: [0.1, Infinity], centerBias: fraction });

    validateNumbers(params.garden, path + '.garden', { scale: [0.3, 1], groundLevel: fraction, flattenStrength: fraction });
    validateNumbers(nature.clearance, path + '.nature.clearance', {});
    for (const category of ['trees', 'bushes', 'rocks'] as const) {
        const base = path + '.nature.' + category;
        const { count, scale } = nature[category];
        // Каждая заявленная модель порождает до 18 попыток размещения на тайле.
        configInteger(count[0], 0, 256, base + '.count.0');
        configInteger(count[1], count[0], 256, base + '.count.1');
        configRange(scale[0], Number.MIN_VALUE, Infinity, base + '.scale.0');
        configRange(scale[1], scale[0], Infinity, base + '.scale.1');
    }

    validateNumbers(mesh, path + '.mesh', { wallCreaseAngle: [0, 180] });
    // Нулевая база допустима. Толщина поверхностей требуется для построения боковых стен.
    for (const [surface, height] of Object.entries(mesh.heights)) {
        configRange(height, ...positive, path + '.mesh.heights.' + surface);
    }
    validateNumbers(mesh.terrain, path + '.mesh.terrain', {
        frequency: positive, lacunarity: positive, gain: fraction, contrast: positive, gridStep: [0.1, Infinity],
    });
    configInteger(mesh.terrain.octaves, 1, 6, path + '.mesh.terrain.octaves');
    configInteger(mesh.terrain.maxVertices, 3, 30000, path + '.mesh.terrain.maxVertices');
    configSeed(mesh.terrain.seed, path + '.mesh.terrain.seed');

    validateNumbers(walls.wall, path + '.walls.wall', { width: positive, height: positive, creaseAngle: [0, 180] });
    validateNumbers(walls.tower, path + '.walls.tower', { radius: positive, height: positive });
    configInteger(walls.tower.segments, 3, 1024, path + '.walls.tower.segments');
    const gate = walls.gate;
    validateNumbers(gate, path + '.walls.gate', {
        width: [gate.archWidth + 2 * gate.towerRadius + 1, Infinity],
        // Над полукруглым сводом нужна перемычка толщиной в одну единицу.
        height: positive, archWidth: positive, archHeight: [gate.archWidth / 2, gate.height - 1],
        towerRadius: positive, towerHeight: positive,
    });
    configInteger(gate.archSegments, 2, 1024, path + '.walls.gate.archSegments');
    validateNumbers(walls.merlon, path + '.walls.merlon', {
        width: [0.1, Infinity], height: positive, depth: positive,
    });

    validateNumbers(town, path + '.town', {});
    configSeed(town.seed, path + '.town.seed');
    validateNumbers(town.centerProps, path + '.town.centerProps', { wellMinRadius: positive, fountainMinRadius: positive });
    if (town.centerProps.fountainMinRadius <= town.centerProps.wellMinRadius) {
        throw new Error(path + '.town.centerProps.fountainMinRadius: значение должно быть больше wellMinRadius');
    }
    validateNumbers(town.square, path + '.town.square', {
        fullSizeArea: [town.square.minCityArea, Infinity], maxRadius: [town.square.minRadius, Infinity],
        approachMax: [town.square.approachMin, Infinity],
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
    // Улица обходится шагом в ширину дома, поэтому эта длина ограничивает число итераций.
    configRange(town.houses.widthMin * town.houses.scale, 0.1, Infinity, path + '.town.houses.widthMin');
    configRange(town.sdf.texelsPerUnit, 0.01, Infinity, path + '.town.sdf.texelsPerUnit');
    configInteger(town.sdf.maxSize, 1, 4096, path + '.town.sdf.maxSize');
    return { params, warnings: [] };
}

function fnv1a(text: string): string {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
        h ^= text.charCodeAt(i);
        h = Math.imul(h, 16777619) >>> 0;
    }
    return h.toString(16).padStart(8, '0');
}

/** Текст пресета для сохранения из песочницы. */
export function serializeGeometryParams(params: GeometryParams): string {
    return JSON.stringify(params, null, 2) + '\n';
}

/** Толщина включённых стен влияет на резерв у садов. Остальной декор строится поверх бандла. */
export function hashGeometryParams(params: GeometryParams, mode: 'all' | 'tile' = 'all'): string {
    const { shapes, tessellation, noise, noiseByType, junction, junctionProps, decor, roadCurbs, spots, mesh, garden, walls } = params;
    const source = mode === 'tile'
        ? { shapes, tessellation, noise, noiseByType, junction, junctionProps,
            wellDiameter: decor.wellDiameter, signpostWidth: decor.signpostWidth, roadCurbs, spots, mesh, garden,
            gardenWallWidth: walls.enabled ? walls.wall.width : 0 }
        : params;
    return fnv1a(JSON.stringify(source, (_, value: unknown) =>
        configRecord(value) ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value
    ));
}
