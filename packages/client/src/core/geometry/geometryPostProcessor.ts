/** Параметры и пространственная выборка Перлина для городов и дорог экземпляра тайла. */
import type { Point } from '@fiefdom/shared/core/geometry.types';
import { createSeededRandom } from '@fiefdom/shared/prng/seedRandom';
import { createNoise2D, type Noise2D } from './generators/perlin';
import { HALF } from './generators/sides';
import type { TessellationResult } from './types';

export interface CommonNoiseSettings {
    useSeedOffset: boolean;
    offsetX: number;
    offsetY: number;
}

export interface CityNoiseSettings {
    areaAmplitude: number;
    areaFrequency: number;
    fadeDistance: number;
}

export interface RoadNoiseSettings {
    lineAmplitude: number;
    lineFrequency: number;
    widthVariation: number;
    endpointLockLength: number;
    fadeDistance: number;
}

export const NOISE_PARAMS: Readonly<CommonNoiseSettings> = { useSeedOffset: true, offsetX: 0, offsetY: 0 };
export const CITY_NOISE_PARAMS: Readonly<CityNoiseSettings> = { areaAmplitude: 15, areaFrequency: 0.01, fadeDistance: 25 };
export const ROAD_NOISE_PARAMS: Readonly<RoadNoiseSettings> = {
    lineAmplitude: 18, lineFrequency: 0.025, widthVariation: 0.7, endpointLockLength: 4, fadeDistance: 25,
};

export interface NoiseByType {
    city?: Partial<CityNoiseSettings>;
    road?: Partial<RoadNoiseSettings>;
}
export type NoiseFeatureType = keyof NoiseByType;
export type NoiseSettings = CommonNoiseSettings & RoadNoiseSettings;
export interface NoiseOptions extends Partial<NoiseSettings> {
    readonly enabled?: boolean;
    readonly byType?: NoiseByType;
}

const num = (v: number | undefined, d: number, min: number, max: number): number =>
    Math.min(max, Math.max(min, v !== undefined && Number.isFinite(v) ? v : d));

export function resolveCommonNoise(o: Partial<CommonNoiseSettings> = {}): CommonNoiseSettings {
    return {
        useSeedOffset: o.useSeedOffset ?? NOISE_PARAMS.useSeedOffset,
        offsetX: num(o.offsetX, NOISE_PARAMS.offsetX, -1000, 1000),
        offsetY: num(o.offsetY, NOISE_PARAMS.offsetY, -1000, 1000),
    };
}

export function resolveCityNoise(o: Partial<CityNoiseSettings> = {}): CityNoiseSettings {
    return {
        areaAmplitude: num(o.areaAmplitude, CITY_NOISE_PARAMS.areaAmplitude, 0, 1000),
        areaFrequency: num(o.areaFrequency, CITY_NOISE_PARAMS.areaFrequency, 1e-4, 10),
        fadeDistance: num(o.fadeDistance, CITY_NOISE_PARAMS.fadeDistance, 0, HALF * 2),
    };
}

export function resolveRoadNoise(o: Partial<RoadNoiseSettings> = {}): RoadNoiseSettings {
    return {
        lineAmplitude: num(o.lineAmplitude, ROAD_NOISE_PARAMS.lineAmplitude, 0, 1000),
        lineFrequency: num(o.lineFrequency, ROAD_NOISE_PARAMS.lineFrequency, 1e-4, 10),
        widthVariation: num(o.widthVariation, ROAD_NOISE_PARAMS.widthVariation, 0, HALF),
        endpointLockLength: num(o.endpointLockLength, ROAD_NOISE_PARAMS.endpointLockLength, 0, HALF),
        fadeDistance: num(o.fadeDistance, ROAD_NOISE_PARAMS.fadeDistance, 1, HALF * 2),
    };
}

export function resolveNoiseSettings(o: Partial<NoiseSettings> = {}): NoiseSettings {
    return { ...resolveCommonNoise(o), ...resolveRoadNoise(o) };
}

/** Нулевая скорость изменения на обоих концах зоны затухания. */
export function smootherstep(t: number): number {
    const x = Math.max(0, Math.min(1, t));
    return x * x * x * (x * (x * 6 - 15) + 10);
}

export interface NoiseSampler {
    readonly line: Noise2D;
    readonly width: Noise2D;
}

/** Одна решётка и один сдвиг на экземпляр. Частота меняет пространственный масштаб выборки. */
export function createTileNoise(seed: string, settings: CommonNoiseSettings) {
    const noise = createNoise2D(seed);
    let ox = settings.offsetX;
    let oy = settings.offsetY;
    if (settings.useSeedOffset) {
        const rng = createSeededRandom(`${seed}::noise-offset`);
        ox += rng() * 128 + 0.37;
        oy += rng() * 128 + 0.61;
    }
    return (freq: number, shiftX = 0, shiftY = 0): Noise2D =>
        (x, y) => noise(x * freq + ox + shiftX, y * freq + oy + shiftY);
}

export function createRoadSampler(
    seed: string, settings: NoiseSettings, make = createTileNoise(seed, settings),
): NoiseSampler {
    return { line: make(settings.lineFrequency), width: make(settings.lineFrequency, 41.3, 17.9) };
}

/** Максимальный выход геометрии за квадрат тайла в юнитах. */
export function measureOutOfTile(tessellation: TessellationResult): number {
    let max = 0;
    const check = (p: Point): void => {
        max = Math.max(max, Math.abs(p[0]) - HALF, Math.abs(p[1]) - HALF);
    };
    for (const mp of tessellation.areas.values()) {
        for (const polygon of mp) for (const ring of polygon) ring.forEach(check);
    }
    for (const line of tessellation.lines.values()) {
        line.center.forEach(check);
        line.left.forEach(check);
        line.right.forEach(check);
    }
    return max < 1e-6 ? 0 : max;
}
