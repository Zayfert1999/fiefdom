/** Общие для игры и песочницы параметры флагов и строительства дорожных бордюров. */
import rawParams from './renderParams.json';

export interface FlagWindParams {
  enabled: boolean;
  directionDegrees: number;
  amplitude: number;
  frequency: number;
  speed: number;
  secondaryAmplitude: number;
  secondaryFrequency: number;
  secondarySpeed: number;
}

export interface FlagParams {
  enabled: boolean;
  scale: number;
  appearFrom: number;
  wind: FlagWindParams;
}

export interface RenderParams {
  flags: FlagParams;
  roads: RoadRenderParams;
}

export interface RoadRenderParams {
  enabled: boolean;
  bollards: boolean;
  wave: boolean;
  buildFraction: number;
  minSpreadMs: number;
  maxSpreadMs: number;
  riseMs: number;
}

export const ROAD_RENDER_LIMITS = {
  buildFraction: [0.2, 1], minSpreadMs: [0, 1400], maxSpreadMs: [0, 2500], riseMs: [80, 650],
} as const;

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

export const DEFAULT_RENDER_PARAMS: RenderParams = {
  roads: { enabled: true, bollards: true, wave: true, buildFraction: 0.7, minSpreadMs: 180, maxSpreadMs: 1700, riseMs: 320 },
  flags: {
    enabled: true, scale: 1, appearFrom: 0.6667,
    wind: {
      enabled: true, directionDegrees: 0,
      amplitude: 0.13, frequency: 6.7, speed: 3.8,
      secondaryAmplitude: 0.045, secondaryFrequency: 10.3, secondarySpeed: 6.1,
    },
  },
};

function record(input: unknown): Record<string, unknown> {
  return typeof input === 'object' && input !== null && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
}

function finite(input: unknown, fallback: number): number {
  return typeof input === 'number' && Number.isFinite(input) ? input : fallback;
}

function clamp(input: unknown, fallback: number, [min, max]: readonly [number, number]): number {
  return Math.min(max, Math.max(min, finite(input, fallback)));
}

export function resolveRenderParams(input: unknown): RenderParams {
  const roads = record(record(input).roads);
  const roadDefaults = DEFAULT_RENDER_PARAMS.roads;
  const flags = record(record(input).flags);
  const wind = record(flags.wind);
  const defaults = DEFAULT_RENDER_PARAMS.flags;
  const direction = finite(wind.directionDegrees, defaults.wind.directionDegrees) % 360;
  return {
    roads: {
      enabled: typeof roads.enabled === 'boolean' ? roads.enabled : roadDefaults.enabled,
      bollards: typeof roads.bollards === 'boolean' ? roads.bollards : roadDefaults.bollards,
      wave: typeof roads.wave === 'boolean' ? roads.wave : roadDefaults.wave,
      buildFraction: clamp(roads.buildFraction, roadDefaults.buildFraction, ROAD_RENDER_LIMITS.buildFraction),
      minSpreadMs: clamp(roads.minSpreadMs, roadDefaults.minSpreadMs, ROAD_RENDER_LIMITS.minSpreadMs),
      maxSpreadMs: clamp(roads.maxSpreadMs, roadDefaults.maxSpreadMs, ROAD_RENDER_LIMITS.maxSpreadMs),
      riseMs: clamp(roads.riseMs, roadDefaults.riseMs, ROAD_RENDER_LIMITS.riseMs),
    },
    flags: {
      enabled: typeof flags.enabled === 'boolean' ? flags.enabled : defaults.enabled,
      scale: clamp(flags.scale, defaults.scale, FLAG_LIMITS.scale),
      appearFrom: clamp(flags.appearFrom, defaults.appearFrom, FLAG_LIMITS.appearFrom),
      wind: {
        enabled: typeof wind.enabled === 'boolean' ? wind.enabled : defaults.wind.enabled,
        directionDegrees: direction < 0 ? direction + 360 : direction || 0,
        amplitude: clamp(wind.amplitude, defaults.wind.amplitude, FLAG_LIMITS.amplitude),
        frequency: clamp(wind.frequency, defaults.wind.frequency, FLAG_LIMITS.frequency),
        speed: clamp(wind.speed, defaults.wind.speed, FLAG_LIMITS.speed),
        secondaryAmplitude: clamp(wind.secondaryAmplitude, defaults.wind.secondaryAmplitude, FLAG_LIMITS.secondaryAmplitude),
        secondaryFrequency: clamp(wind.secondaryFrequency, defaults.wind.secondaryFrequency, FLAG_LIMITS.secondaryFrequency),
        secondarySpeed: clamp(wind.secondarySpeed, defaults.wind.secondarySpeed, FLAG_LIMITS.secondarySpeed),
      },
    },
  };
}

export function parseRenderParams(input: unknown) {
  const flags = record(input).flags;
  if (typeof flags !== 'object' || flags === null || Array.isArray(flags)) {
    throw new Error('В renderParams.json отсутствует объект flags');
  }
  return { params: resolveRenderParams(input), warnings: [] };
}

export function serializeRenderParams(params: RenderParams): string {
  return JSON.stringify(resolveRenderParams(params), null, 2) + '\n';
}

export const RENDER_PARAMS = resolveRenderParams(rawParams);
