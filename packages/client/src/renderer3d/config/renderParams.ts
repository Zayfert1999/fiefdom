/** Проверяет конфигурацию рендера игры, миниатюр и песочницы. */
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import { configColor, configRange, validateConfigShape } from '../../configValidation';
import rawParams from './renderParams.json';

const numeric = 0;
const label = '';
const flag = false;
const brightnessPair: [number, number] = [numeric, numeric];
export const AO_QUALITIES = ['Performance', 'Low', 'Medium', 'High', 'Ultra'] as const;
export type AOQuality = typeof AO_QUALITIES[number];
const aoProfile = { quality: label as AOQuality, halfRes: flag };

const renderShape = {
  fieldShading: {
    heightGradient: { enabled: flag, lowBrightness: numeric, highBrightness: numeric },
    flatShadingStrength: numeric,
  },
  modelGradient: {
    enabled: flag,
    walls: brightnessPair, towers: brightnessPair, gates: brightnessPair,
    buildings: brightnessPair, roofs: brightnessPair,
    trees: brightnessPair, bushes: brightnessPair, rocks: brightnessPair,
    monastery: brightnessPair, garden: brightnessPair, wells: brightnessPair, roadProps: brightnessPair,
  },
  ambientOcclusion: {
    enabled: flag, intensity: numeric, radiusTileRatio: numeric, screenSpaceRadius: flag, neuralDenoise: flag,
    desktop: aoProfile, mobile: aoProfile,
  },
  renderer: { toneMappingExposure: numeric },
  quality: {
    desktop: { dpr: numeric, shadowSize: numeric },
    mobile: { dpr: numeric, shadowSize: numeric, shadowHz: numeric },
  },
  lighting: {
    sun: { intensity: numeric, azimuthDeg: numeric, altitudeDeg: numeric },
    hemisphere: { intensity: numeric }
  },
  shadows: {
    depthOffset: numeric, normalBias: numeric, intensity: numeric,
    cache: { paddingTiles: numeric, safeMarginTiles: numeric, shrinkThreshold: numeric },
  },
  unitContactShadows: {
    enabled: flag, color: label, opacity: numeric, widthScale: numeric, depthScale: numeric, baseHeightRatio: numeric,
    temporaryOpacityFactor: numeric, liftScale: numeric, polygonOffset: { factor: numeric, units: numeric },
  },
  vignette: { enabled: flag, color: label, strength: numeric, start: numeric, end: numeric },
  props: {
    flags: {
      enabled: flag,
      scale: numeric,
      appearFrom: numeric,
      wind: {
        enabled: flag,
        directionDegrees: numeric,
        amplitude: numeric,
        frequency: numeric,
        speed: numeric,
        secondaryAmplitude: numeric,
        secondaryFrequency: numeric,
        secondarySpeed: numeric
      }
    },
    shields: {
      lift: numeric,
      minScreenWidth: numeric,
      maxScale: numeric
    }
  },
  effects: {
    ownership: {
      stripeWidth: numeric,
      gapWidth: numeric,
      angleDeg: numeric,
      stripeOpacity: numeric,
      gapOpacity: numeric,
      fadeRate: numeric,
    },
    lastTileMarker: {
      inset: numeric,
      length: numeric,
      width: numeric,
      colorLighten: numeric,
      opacity: numeric,
      innerBorder: { width: numeric, color: label, opacity: numeric },
      outerBorder: { width: numeric, color: label, opacity: numeric },
      inspectionColor: label,
      animation: {
        enabled: flag, durationMs: numeric, startInsetOffset: numeric, startLengthFactor: numeric, fadeFraction: numeric,
      },
    },
    completion: {
      color: label,
      opacity: numeric,
      pulseMs: numeric,
      road: {
        leadMs: numeric,
        wave: flag,
        buildFraction: numeric,
        minSpreadMs: numeric,
        maxSpreadMs: numeric,
        riseMs: numeric
      },
      city: {
        leadMs: numeric,
        walls: { riseFraction: numeric },
        town: { riseFraction: numeric, startDelay: numeric, stagger: numeric, buckets: numeric }
      },
      monastery: { waveDelayMs: numeric, tileDurationMs: numeric }
    }
  },
  materials: {
    surface: { roughness: numeric, metalness: numeric },
    townRoads: { softness: numeric, lift: numeric }
  }
};

export type RenderParams = typeof renderShape;
export type VisualParams = Pick<RenderParams,
  'fieldShading' | 'modelGradient' | 'ambientOcclusion' | 'unitContactShadows' | 'vignette'>;
export type ModelGradientKind = Exclude<keyof RenderParams['modelGradient'], 'enabled'>;
export const MODEL_GRADIENT_KINDS = Object.keys(renderShape.modelGradient)
  .filter((key): key is ModelGradientKind => key !== 'enabled');
export type FlagParams = RenderParams['props']['flags'];
export type FlagWindParams = FlagParams['wind'];
export type CompletionRenderParams = RenderParams['effects']['completion'];
export type RoadRenderParams = CompletionRenderParams['road'];
export type TownAnimationParams = CompletionRenderParams['city']['town'];

export const ROAD_RENDER_LIMITS = {
  buildFraction: [0.2, 1], minSpreadMs: [0, 1400], maxSpreadMs: [0, 2500], riseMs: [80, 650],
} as const;

export const CITY_ANIMATION_LIMITS = {
  riseFraction: [0.1, 1], startDelay: [0, 0.9], stagger: [0, 0.9], buckets: [1, 16],
} as const;

export const TOWN_ROAD_STYLE_LIMITS = { softness: [0.05, 3], lift: [0.02, 2] } as const;

export const FLAG_LIMITS = {
  scale: [0.25, 2],
  appearFrom: [0, 0.99],
  amplitude: [0, 0.3],
  frequency: [0, 20],
  speed: [0, 15],
  secondaryAmplitude: [0, 0.15],
  secondaryFrequency: [0, 30],
  secondarySpeed: [0, 20],
} as const;

export const RENDER_PARAMS_FILE = 'src/renderer3d/config/renderParams.json';
export const RENDER_PARAMS_ROUTE = '__render-params';


export function parseRenderParams(input: unknown): { params: RenderParams; warnings: readonly string[] } {
  validateConfigShape(input, renderShape, 'renderParams');
  const params = input as RenderParams;
  const { fieldShading, modelGradient, ambientOcclusion: ao } = params;
  configRange(fieldShading.flatShadingStrength, 0, 1, 'renderParams.fieldShading.flatShadingStrength');
  configRange(fieldShading.heightGradient.lowBrightness, 0, 1, 'renderParams.fieldShading.heightGradient.lowBrightness');
  configRange(fieldShading.heightGradient.highBrightness, 1, 2, 'renderParams.fieldShading.heightGradient.highBrightness');
  for (const kind of MODEL_GRADIENT_KINDS) {
    for (const [index, value] of modelGradient[kind].entries()) {
      configRange(value, 0, 2, `renderParams.modelGradient.${kind}.${index}`);
    }
  }
  configRange(ao.intensity, 0, 5, 'renderParams.ambientOcclusion.intensity');
  configRange(ao.radiusTileRatio, 0.001, 1, 'renderParams.ambientOcclusion.radiusTileRatio');
  for (const name of ['desktop', 'mobile'] as const) {
    if (!AO_QUALITIES.includes(ao[name].quality)) {
      throw new Error(`renderParams.ambientOcclusion.${name}.quality: неизвестный профиль`);
    }
  }
  const { renderer, quality, lighting, shadows, materials, props, effects } = params;
  configRange(renderer.toneMappingExposure, 0, Infinity, 'renderParams.renderer.toneMappingExposure');
  for (const name of ['desktop', 'mobile'] as const) {
    const profile = quality[name];
    const path = 'renderParams.quality.' + name;
    configRange(profile.dpr, 0.1, 4, path + '.dpr');
    configRange(profile.shadowSize, 1, 16384, path + '.shadowSize');
    if (!Number.isInteger(profile.shadowSize)) throw new Error(path + '.shadowSize: ожидалось целое число');
  }
  configRange(quality.mobile.shadowHz, 1, 30, 'renderParams.quality.mobile.shadowHz');
  configRange(lighting.sun.intensity, 0, Infinity, 'renderParams.lighting.sun.intensity');
  configRange(lighting.sun.azimuthDeg, -180, 180, 'renderParams.lighting.sun.azimuthDeg');
  configRange(lighting.sun.altitudeDeg, 0, 90, 'renderParams.lighting.sun.altitudeDeg');
  configRange(lighting.hemisphere.intensity, 0, Infinity, 'renderParams.lighting.hemisphere.intensity');
  configRange(shadows.depthOffset, 0, Infinity, 'renderParams.shadows.depthOffset');
  configRange(shadows.normalBias, 0, Infinity, 'renderParams.shadows.normalBias');
  configRange(shadows.intensity, 0, 1, 'renderParams.shadows.intensity');
  const { paddingTiles, safeMarginTiles, shrinkThreshold } = shadows.cache;
  configRange(paddingTiles, 0, Infinity, 'renderParams.shadows.cache.paddingTiles');
  configRange(safeMarginTiles, 0, Infinity, 'renderParams.shadows.cache.safeMarginTiles');
  if (paddingTiles > 0 && safeMarginTiles >= paddingTiles) {
    throw new Error('renderParams.shadows.cache.safeMarginTiles: запас должен превышать безопасный отступ');
  }
  configRange(shrinkThreshold, 0, 1, 'renderParams.shadows.cache.shrinkThreshold');
  if (shrinkThreshold === 1) throw new Error('renderParams.shadows.cache.shrinkThreshold: ожидается значение меньше 1');
  const { unitContactShadows: contact, vignette } = params;
  configColor(contact.color, 'renderParams.unitContactShadows.color');
  for (const key of ['opacity', 'baseHeightRatio', 'temporaryOpacityFactor'] as const) {
    configRange(contact[key], 0, 1, 'renderParams.unitContactShadows.' + key);
  }
  for (const key of ['widthScale', 'depthScale', 'baseHeightRatio'] as const) {
    if (contact[key] <= 0) throw new Error('renderParams.unitContactShadows.' + key + ': ожидается положительное число');
  }
  configRange(contact.liftScale, 1, Infinity, 'renderParams.unitContactShadows.liftScale');
  configColor(vignette.color, 'renderParams.vignette.color');
  for (const key of ['strength', 'start', 'end'] as const) configRange(vignette[key], 0, 1, 'renderParams.vignette.' + key);
  if (vignette.end <= vignette.start) throw new Error('renderParams.vignette.end: ожидается значение больше начала затухания');
  configRange(props.shields.lift, 0, Infinity, 'renderParams.props.shields.lift');
  configRange(props.shields.minScreenWidth, 0, Infinity, 'renderParams.props.shields.minScreenWidth');
  configRange(props.shields.maxScale, 1, Infinity, 'renderParams.props.shields.maxScale');
  configRange(materials.surface.roughness, 0, 1, 'renderParams.materials.surface.roughness');
  configRange(materials.surface.metalness, 0, 1, 'renderParams.materials.surface.metalness');
  configRange(materials.townRoads.softness, ...TOWN_ROAD_STYLE_LIMITS.softness, 'renderParams.materials.townRoads.softness');
  configRange(materials.townRoads.lift, ...TOWN_ROAD_STYLE_LIMITS.lift, 'renderParams.materials.townRoads.lift');
  const { flags } = props;
  configRange(flags.scale, ...FLAG_LIMITS.scale, 'renderParams.props.flags.scale');
  configRange(flags.appearFrom, ...FLAG_LIMITS.appearFrom, 'renderParams.props.flags.appearFrom');
  configRange(flags.wind.directionDegrees, 0, 360, 'renderParams.props.flags.wind.directionDegrees');
  for (const key of ['amplitude', 'frequency', 'speed', 'secondaryAmplitude', 'secondaryFrequency', 'secondarySpeed'] as const) {
    configRange(flags.wind[key], FLAG_LIMITS[key][0], FLAG_LIMITS[key][1], 'renderParams.props.flags.wind.' + key);
  }
  const { completion, ownership, lastTileMarker } = effects;
  const ownershipPath = 'renderParams.effects.ownership';
  // Нижняя граница сохраняет порядок границ clamp при сглаживании полос.
  configRange(ownership.stripeWidth, 0.001, Infinity, ownershipPath + '.stripeWidth');
  configRange(ownership.gapWidth, 0, Infinity, ownershipPath + '.gapWidth');
  configRange(ownership.angleDeg, -360, 360, ownershipPath + '.angleDeg');
  configRange(ownership.stripeOpacity, 0, 1, ownershipPath + '.stripeOpacity');
  configRange(ownership.gapOpacity, 0, 1, ownershipPath + '.gapOpacity');
  configRange(ownership.fadeRate, Number.EPSILON, Infinity, ownershipPath + '.fadeRate');

  const markerPath = 'renderParams.effects.lastTileMarker';
  const { inset, length, width, innerBorder, outerBorder, animation } = lastTileMarker;
  configRange(inset, 0, TILE_SIZE / 2, markerPath + '.inset');
  configRange(length, Number.EPSILON, TILE_SIZE / 2 - inset, markerPath + '.length');
  configRange(width, Number.EPSILON, length, markerPath + '.width');
  for (const [name, border] of Object.entries({ innerBorder, outerBorder })) {
    configRange(border.width, 0, inset, `${markerPath}.${name}.width`);
    configColor(border.color, `${markerPath}.${name}.color`);
    configRange(border.opacity, 0, 1, `${markerPath}.${name}.opacity`);
  }
  const borderWidth = innerBorder.width + outerBorder.width;
  configRange(borderWidth, 0, inset, markerPath + '.outerBorder.width');
  // Контур должен помещаться на тайле и оставлять зазор между соседними углами.
  if (inset + length + borderWidth >= TILE_SIZE / 2) {
    throw new Error(markerPath + '.length: углы маркера пересекаются');
  }
  configColor(lastTileMarker.inspectionColor, markerPath + '.inspectionColor');
  configRange(lastTileMarker.colorLighten, 0, 1, markerPath + '.colorLighten');
  configRange(lastTileMarker.opacity, 0, 1, markerPath + '.opacity');
  configRange(animation.durationMs, animation.enabled ? Number.EPSILON : 0, Infinity, markerPath + '.animation.durationMs');
  configRange(animation.startLengthFactor, width / length, 1, markerPath + '.animation.startLengthFactor');
  configRange(animation.startInsetOffset, 0, TILE_SIZE / 2 - inset, markerPath + '.animation.startInsetOffset');
  configRange(animation.fadeFraction, Number.EPSILON, 1, markerPath + '.animation.fadeFraction');
  if (inset + animation.startInsetOffset + length * animation.startLengthFactor + borderWidth >= TILE_SIZE / 2) {
    throw new Error(markerPath + '.animation.startInsetOffset: углы маркера пересекаются в начале');
  }

  const path = 'renderParams.effects.completion';
  configColor(completion.color, path + '.color');
  configRange(completion.opacity, 0, 1, path + '.opacity');
  configRange(completion.pulseMs, 80, 1000, path + '.pulseMs');
  configRange(completion.road.leadMs, 0, 400, path + '.road.leadMs');
  configRange(completion.city.leadMs, 0, 400, path + '.city.leadMs');
  for (const key of ['buildFraction', 'minSpreadMs', 'maxSpreadMs', 'riseMs'] as const) {
    configRange(completion.road[key], ROAD_RENDER_LIMITS[key][0], ROAD_RENDER_LIMITS[key][1], path + '.road.' + key);
  }
  if (completion.road.minSpreadMs > completion.road.maxSpreadMs) {
    throw new Error(path + '.road.minSpreadMs: минимум превышает максимум');
  }
  configRange(completion.city.walls.riseFraction, ...CITY_ANIMATION_LIMITS.riseFraction, path + '.city.walls.riseFraction');
  configRange(completion.city.town.riseFraction, ...CITY_ANIMATION_LIMITS.riseFraction, path + '.city.town.riseFraction');
  configRange(completion.city.town.startDelay, ...CITY_ANIMATION_LIMITS.startDelay, path + '.city.town.startDelay');
  configRange(completion.city.town.stagger, ...CITY_ANIMATION_LIMITS.stagger, path + '.city.town.stagger');
  configRange(completion.city.town.buckets, ...CITY_ANIMATION_LIMITS.buckets, path + '.city.town.buckets');
  if (!Number.isInteger(completion.city.town.buckets)) throw new Error(path + '.city.town.buckets: ожидалось целое число');
  configRange(completion.monastery.waveDelayMs, 0, 3000, path + '.monastery.waveDelayMs');
  configRange(completion.monastery.tileDurationMs, 80, 3000, path + '.monastery.tileDurationMs');
  return { params, warnings: [] };
}

export function serializeRenderParams(params: RenderParams): string {
  return JSON.stringify(params, null, 2) + '\n';
}

export const RENDER_PARAMS = parseRenderParams(rawParams).params;

if (import.meta.hot) import.meta.hot.accept();
