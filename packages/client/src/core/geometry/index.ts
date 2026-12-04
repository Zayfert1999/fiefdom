// packages/client/src/core/geometry/index.ts
// ============================================
// 📦 ЭКСПОРТ ГЕОМЕТРИЧЕСКИХ МОДУЛЕЙ
// Публичные точки входа для сборки тайла, рендера и песочницы.
// ============================================
export { processTileGeometry, computeTileGeometry } from './geometryProcessor';
export type { ProcessOptions } from './geometryProcessor';

// 🌟 Типы из нового файла
export type {
    TileGeometryResult,
    TessellationResult,
    DecorationResult,
    ClippingResult,
    FieldComputationResult,
    AssignmentResult,
} from './types';

export { toPathD, ringToPathD } from './geometryToSvg';
export {
    subtractPolygons, subtractOne, unionPolygons, intersectPolygons, TILE_SQUARE,
} from './booleanOps';
export {
    tessellateArea, sampleCity, tessellateLine, tessellateFeature, TESSELLATION,
    TESSELLATION_CONFIG, DEFAULT_TESSELLATION_PARAMS,
    resolveTessellationParams, computeLineNormals,
} from './tessellate';
export type { TessellatedLine, TessellationParams } from './tessellate';
export {
    pointInRing, pointInPolygon, multiPolygonContainsPoint,
} from './geometryPointInPolygon';

// 🌊 Шум Перлина
export { createNoise2D, createFBM } from './generators/perlin';
export type { Noise2D } from './generators/perlin';

// 🔧 Пост-процессор
export {
    NOISE_PARAMS, CITY_NOISE_PARAMS, ROAD_NOISE_PARAMS, resolveCityNoise, resolveRoadNoise, measureOutOfTile,
} from './geometryPostProcessor';
export type {
    NoiseOptions, CommonNoiseSettings, CityNoiseSettings, RoadNoiseSettings, NoiseByType,
} from './geometryPostProcessor';
export type { CityDiagnostic } from './cityDeformation';

// 📍 Споты мипла и щита (вычисляются из геометрии)
export {
    DEFAULT_SPOT_PARAMS,
    resolveSpotParams,
    computeTileSpots,
    poleOfInaccessibility,
    bestPole,
    maximizeDistance,
    signedDistanceToPolygon,
} from './spots';
export { SHIELD_ANCHORS } from './spots';
export type { SpotParams, FeatureSpot, SpotMethod, PoleResult, ShieldAnchor } from './spots';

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
} from './geometryParams';
export type {
    GeometryParams,
    GeometryParamsInput,
    TileParamOverride,
    ResolvedTileParams,
    ParseGeometryParamsResult,
} from './geometryParams';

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
} from './generators';
export type {
    GenerateOptions, GeneratedGeometries, PlazaParams,
    CityShapeParams, MonasteryShapeParams, RoadShapeParams, ShapeParams, ShapeParamsInput,
} from './generators';

// 🏰 Городские стены
export {
    DEFAULT_WALL_PARAMS, WALL_PARAM_LIMITS, resolveWallParams, mergeWallParams, wallParamsKey,
    easeOutBack, wallGrowthAt,
} from './wallParams';
export type {
    WallParams, WallParamsInput, WallBodyParams, TowerParams, GateParams, MerlonParams,
} from './wallParams';

// Типы из shared
export type {
    Point, Ring, Polygon, MultiPolygon,
    AreaGeometry, LineGeometry, FeatureGeometry,
} from '@fiefdom/shared/core/geometry.types';

export * from './terrain';
