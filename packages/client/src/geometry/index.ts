// packages/client/src/geometry/index.ts
// ============================================
// 📦 ЭКСПОРТ ГЕОМЕТРИЧЕСКИХ МОДУЛЕЙ
// Публичные точки входа для сборки тайла, рендера и песочницы.
// ============================================
export { processTileGeometry } from './tile/geometryProcessor';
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
    tessellateArea, sampleCity, tessellateLine, tessellateFeature,
    computeLineNormals,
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
    measureOutOfTile,
} from './tile/geometryPostProcessor';
export type {
    CommonNoiseSettings, CityNoiseSettings, RoadNoiseSettings,
} from './tile/geometryPostProcessor';
export type { CityDiagnostic } from './tile/cities/cityDeformation';

// 📍 Споты миплов (вычисляются из геометрии)
export type { FeatureSpot, SpotMethod, SpotParams } from './tile/spots';
export {
    computeTileSpots,
    poleOfInaccessibility,
    bestPole,
    maximizeDistance,
    signedDistanceToPolygon,
} from './tile/spots';

// 🎛 Единый набор параметров (geometryParams.json)
export {
    NOISE_FEATURE_TYPES,
    parseGeometryParams,
    serializeGeometryParams,
    hashGeometryParams,
    cloneGeometryParams,
} from './config/geometryParams';
export type {
    GeometryParams,
    ParseGeometryParamsResult,
} from './config/geometryParams';

// Генераторы
export {
    withGeneratedGeometry,
    generateFeatureGeometries,
    SHAPE_PARAM_LIMITS,
    roadCornerRadiusFloor,
    generatePlazas,
    computeFieldPolygons,
    assignFieldFeatures,
} from './tile/generators/index.ts';
export type {
    GenerateOptions, GeneratedGeometries, PlazaParams,
    CityShapeParams, MonasteryShapeParams, RoadShapeParams, ShapeParams,
} from './tile/generators/index.ts';

// 🏰 Городские стены
export {
    WALL_PARAM_LIMITS, wallParamsKey,
    easeOutBack, wallGrowthAt,
} from './city/walls/wallParams';
export type {
    WallParams, WallBodyParams, TowerParams, GateParams, MerlonParams,
} from './city/walls/wallParams';

// Типы из shared
export type {
    Point, Ring, Polygon, MultiPolygon,
    AreaGeometry, LineGeometry, FeatureGeometry,
} from '@fiefdom/shared/geometry/types';

export * from './terrain/terrain';
