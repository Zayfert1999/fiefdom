// packages/client/src/geometry/index.ts
// ============================================
// 📦 ЭКСПОРТ ГЕОМЕТРИЧЕСКИХ МОДУЛЕЙ
// Публичные точки входа для сборки тайла, рендера и песочницы.
// ============================================
export { processTileGeometry, computeTileGeometry } from './tile/geometryProcessor';
export type { ProcessOptions } from './tile/geometryProcessor';

// 🌟 Типы из нового файла
export type {
    TileGeometryResult,
    TessellationResult,
    DecorationResult,
    ClippingResult,
    FieldComputationResult,
    AssignmentResult,
} from './tile/types';

export { toPathD, ringToPathD } from './svg/geometryToSvg';
export {
    subtractPolygons, subtractOne, unionPolygons, intersectPolygons,
} from './math/booleanOps';
export {
    tessellateArea, sampleCity, tessellateLine, tessellateFeature, TESSELLATION,
    TESSELLATION_CONFIG, DEFAULT_TESSELLATION_PARAMS,
    resolveTessellationParams, computeLineNormals,
} from './tile/tessellate';
export type { TessellatedLine, TessellationParams } from './tile/tessellate';
export {
    pointInRing, pointInPolygon, multiPolygonContainsPoint,
} from './math/pointInPolygon';

// 🌊 Шум Перлина
export { createNoise2D, createFBM } from './math/perlin';
export type { Noise2D } from './math/perlin';

// 🔧 Пост-процессор
export {
    NOISE_PARAMS, CITY_NOISE_PARAMS, ROAD_NOISE_PARAMS, resolveCityNoise, resolveRoadNoise, measureOutOfTile,
} from './tile/geometryPostProcessor';
export type {
    NoiseOptions, CommonNoiseSettings, CityNoiseSettings, RoadNoiseSettings, NoiseByType,
} from './tile/geometryPostProcessor';
export type { CityDiagnostic } from './tile/cities/cityDeformation';

// 📍 Споты мипла и щита (вычисляются из геометрии)
export {
    DEFAULT_SPOT_PARAMS,
    resolveSpotParams,
    computeTileSpots,
    poleOfInaccessibility,
    bestPole,
    maximizeDistance,
    signedDistanceToPolygon,
} from './tile/spots';
export { SHIELD_ANCHORS } from './tile/spots';
export type { SpotParams, FeatureSpot, SpotMethod, PoleResult, ShieldAnchor } from './tile/spots';

// 🎛 Единый набор параметров (geometryParams.json)
export {
    GEOMETRY_PARAMS_VERSION,
    DEFAULT_GEOMETRY_PARAMS,
    NOISE_FEATURE_TYPES,
    resolveGeometryParams,
    parseGeometryParams,
    serializeGeometryParams,
    hashGeometryParams,
    resolveTileParams,
    cloneGeometryParams,
} from './config/geometryParams';
export type {
    GeometryParams,
    GeometryParamsInput,
    TileParamOverride,
    ResolvedTileParams,
    ParseGeometryParamsResult,
} from './config/geometryParams';

// Генераторы
export {
    withGeneratedGeometry,
    generateFeatureGeometries,
    CITY_PARAMS,
    ROAD_PARAMS,
    DEFAULT_SHAPE_PARAMS,
    SHAPE_PARAM_LIMITS,
    resolveShapeParams,
    roadCornerRadiusFloor,
    generatePlazas,
    DEFAULT_PLAZA_PARAMS,
    resolvePlazaParams,
    computeFieldPolygons,
    assignFieldFeatures,
} from './tile/generators/index.ts';
export type {
    GenerateOptions, GeneratedGeometries, PlazaParams,
    CityShapeParams, MonasteryShapeParams, RoadShapeParams, ShapeParams, ShapeParamsInput,
} from './tile/generators/index.ts';

// 🏰 Городские стены
export {
    DEFAULT_WALL_PARAMS, WALL_PARAM_LIMITS, resolveWallParams, mergeWallParams, wallParamsKey,
    easeOutBack, wallGrowthAt,
} from './city/walls/wallParams';
export type {
    WallParams, WallParamsInput, WallBodyParams, TowerParams, GateParams, MerlonParams,
} from './city/walls/wallParams';

// Типы из shared
export type {
    Point, Ring, Polygon, MultiPolygon,
    AreaGeometry, LineGeometry, FeatureGeometry,
} from '@fiefdom/shared/geometry/types';

export * from './terrain/terrain';
