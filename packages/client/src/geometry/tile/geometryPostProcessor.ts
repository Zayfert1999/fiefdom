/** Параметры и пространственная выборка Перлина для городов и дорог экземпляра тайла. */
import type { Point } from '@fiefdom/shared/geometry/types';
import { createSeededRandom } from '@fiefdom/shared/prng/seedRandom';
import { createNoise2D, type Noise2D } from '../math/perlin';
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

export interface RoadDeformationSettings {
    deformationAmplitude: number;
    noiseAmplitude: number;
    noiseFrequency: number;
    endpointLockLength: number;
}

/** Нулевая скорость изменения на обоих концах зоны затухания. */
export function smootherstep(t: number): number {
    const x = Math.max(0, Math.min(1, t));
    return x * x * x * (x * (x * 6 - 15) + 10);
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
    return (freq: number): Noise2D =>
        (x, y) => noise(x * freq + ox, y * freq + oy);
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
