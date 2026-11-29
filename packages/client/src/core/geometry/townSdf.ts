// packages/client/src/core/geometry/townSdf.ts
// ============================================
// 🛣 SDF-ПЛЕЙН ПЛОЩАДИ И УЛИЦ
// ============================================
// Чистый модуль (без three и React). Граф улиц города и главная площадь запекаются в текстуру
// знаковых расстояний; рисует их шейдер на одном плоском четырёхугольнике над поверхностью города.
//
// Текстура RGBA8, по каналам — три слоя (знаковое расстояние до края фигуры, <0 внутри):
//   R — главные улицы, G — второстепенные улицы, B — главная площадь, A — не используется.
// Расстояние кодируется в диапазоне ±band мировых единиц: v = (0.5 + d / (2·band))·255.
// Края получаются чёткими при любом зуме: шейдер берёт покрытие как clamp(0.5 − d / ширина_края, 0, 1),
// ширина края — не меньше шага экранного пикселя (fwidth) и не меньше `softness` мировых единиц.
//
// Зачем так, а не лентами-мешами:
//   • один квад на город вместо тысяч треугольников (16 тайлов: ~11k треугольников лент);
//   • нет z-fighting между слоями (слои смешивает шейдер) и стыков лент на перекрёстках;
//   • плавный край, бордюр, затухание и «рост» дорог — дёшево, из значения расстояния.
//
// Запекание идёт растеризацией по сегментам: каждый сегмент обновляет только тексели своего
// ограничивающего прямоугольника, поэтому стоимость ~ длина улиц, а не размер текстуры.
//
// Координаты — мировые [x, z]; плейн лежит на высоте `lift` над поверхностью города.
// ============================================
import { hexToLinear } from './tileMesh';
import type { TownLayout, TownStreet } from './townGeometry';
import type { TownParams } from './townParams';

/** Половина диапазона кодирования расстояния, мировых единиц */
export const TOWN_SDF_BAND = 3;

export interface TownSdfPlane {
    /** Текстура RGBA8: R — главные улицы, G — второстепенные, B — площадь */
    readonly data: Uint8Array;
    readonly width: number;
    readonly height: number;
    /** Сторона текселя, мировых единиц */
    readonly texelSize: number;
    /** Половина диапазона кодирования расстояния, мировых единиц */
    readonly band: number;
    /** Ширина размытия края, мировых единиц */
    readonly softness: number;
    /** Высота плейна над поверхностью города */
    readonly lift: number;
    /** Мировая область, покрытая текстурой: [minX, minZ, maxX, maxZ] */
    readonly bounds: readonly [number, number, number, number];
    /** Четырёхугольник плейна: позиции, uv, нормали и индексы (лицом вверх, y = 0) */
    readonly quad: {
        readonly positions: Float32Array;
        readonly uvs: Float32Array;
        readonly normals: Float32Array;
        readonly indices: Uint32Array;
    };
    /** Цвета слоёв #rrggbb */
    readonly colors: { readonly main: string; readonly side: string; readonly square: string };
    /** Те же цвета в линейном пространстве (как вершинные цвета остальных мешей): прямо в uniform шейдера */
    readonly linear: { readonly main: readonly [number, number, number]; readonly side: readonly [number, number, number]; readonly square: readonly [number, number, number] };
}

/** Расстояние от точки до отрезка */
function segmentDistance(x: number, z: number, ax: number, az: number, bx: number, bz: number): number {
    const dx = bx - ax;
    const dz = bz - az;
    const l2 = dx * dx + dz * dz;
    const t = l2 > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / l2)) : 0;
    return Math.hypot(x - (ax + dx * t), z - (az + dz * t));
}

/**
 * Запекает площадь и улицы раскладки в SDF-плейн. null — рисовать нечего.
 * Разрешение: `params.sdf.texelsPerUnit`; у очень больших городов тексель укрупняется до `maxSize`.
 */
export function buildTownSdf(layout: TownLayout, params: TownParams): TownSdfPlane | null {
    if (layout.streets.length === 0 && layout.squares.length === 0) return null;
    const band = TOWN_SDF_BAND;
    const Z = params.sdf;

    // Границы фигур с запасом на диапазон кодирования
    let minX = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxZ = -Infinity;
    const grow = (x: number, z: number, r: number): void => {
        minX = Math.min(minX, x - r);
        maxX = Math.max(maxX, x + r);
        minZ = Math.min(minZ, z - r);
        maxZ = Math.max(maxZ, z + r);
    };
    for (const street of layout.streets) for (const [x, z] of street.points) grow(x, z, street.width / 2 + band + 1);
    for (const sq of layout.squares) grow(sq.x, sq.z, sq.radius + band + 1);

    const texelSize = Math.max(1 / Z.texelsPerUnit, Math.max(maxX - minX, maxZ - minZ) / Z.maxSize);
    const width = Math.max(2, Math.ceil((maxX - minX) / texelSize));
    const height = Math.max(2, Math.ceil((maxZ - minZ) / texelSize));
    // Область подгоняется под целое число текселей: uv плейна ложатся ровно на текстуру
    maxX = minX + width * texelSize;
    maxZ = minZ + height * texelSize;

    const main = new Float32Array(width * height).fill(band);
    const side = new Float32Array(width * height).fill(band);
    const square = new Float32Array(width * height).fill(band);

    /** Обновляет слой расстоянием `shape(x, z)` на тексельной области [x0, x1] × [z0, z1] (мировые границы) */
    const stamp = (layer: Float32Array, x0: number, z0: number, x1: number, z1: number, shape: (x: number, z: number) => number): void => {
        const i0 = Math.max(0, Math.floor((x0 - minX) / texelSize));
        const i1 = Math.min(width - 1, Math.ceil((x1 - minX) / texelSize));
        const j0 = Math.max(0, Math.floor((z0 - minZ) / texelSize));
        const j1 = Math.min(height - 1, Math.ceil((z1 - minZ) / texelSize));
        for (let j = j0; j <= j1; j++) {
            const z = minZ + (j + 0.5) * texelSize;
            for (let i = i0; i <= i1; i++) {
                const d = shape(minX + (i + 0.5) * texelSize, z);
                const k = j * width + i;
                if (d < layer[k]) layer[k] = Math.max(-band, d);
            }
        }
    };

    const stampStreet = (street: TownStreet, layer: Float32Array): void => {
        const hw = street.width / 2;
        const reach = hw + band;
        const pts = street.points;
        for (let s = 0; s < pts.length - 1; s++) {
            const [ax, az] = pts[s];
            const [bx, bz] = pts[s + 1];
            stamp(layer, Math.min(ax, bx) - reach, Math.min(az, bz) - reach, Math.max(ax, bx) + reach, Math.max(az, bz) + reach, (x, z) =>
                segmentDistance(x, z, ax, az, bx, bz) - hw
            );
        }
        // Улица из одной точки (вырожденная) — круг
        if (pts.length === 1) {
            const [px, pz] = pts[0];
            stamp(layer, px - reach, pz - reach, px + reach, pz + reach, (x, z) => Math.hypot(x - px, z - pz) - hw);
        }
    };
    for (const street of layout.streets) stampStreet(street, street.kind === 'main' ? main : side);
    for (const sq of layout.squares) {
        const reach = sq.radius + band;
        stamp(square, sq.x - reach, sq.z - reach, sq.x + reach, sq.z + reach, (x, z) => Math.hypot(x - sq.x, z - sq.z) - sq.radius);
    }

    const encode = (d: number): number => Math.round(Math.min(1, Math.max(0, 0.5 + d / (2 * band))) * 255);
    const data = new Uint8Array(width * height * 4);
    for (let k = 0; k < width * height; k++) {
        data[k * 4] = encode(main[k]);
        data[k * 4 + 1] = encode(side[k]);
        data[k * 4 + 2] = encode(square[k]);
        data[k * 4 + 3] = 255;
    }

    // Плейн лицом вверх; uv (0,0) — угол (minX, minZ), строки текстуры идут по возрастанию z
    const quad = {
        positions: new Float32Array([minX, 0, minZ, minX, 0, maxZ, maxX, 0, minZ, maxX, 0, maxZ]),
        uvs: new Float32Array([0, 0, 0, 1, 1, 0, 1, 1]),
        normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
        indices: new Uint32Array([0, 1, 2, 2, 1, 3]),
    };

    return {
        data,
        width,
        height,
        texelSize,
        band,
        softness: Z.softness,
        lift: Z.lift,
        bounds: [minX, minZ, maxX, maxZ],
        quad,
        colors: { main: params.colors.mainStreet, side: params.colors.sideStreet, square: params.colors.square },
        linear: {
            main: hexToLinear(params.colors.mainStreet),
            side: hexToLinear(params.colors.sideStreet),
            square: hexToLinear(params.colors.square),
        },
    };
}

/**
 * Покрытие слоя в мировой точке — то же, что считает шейдер, но на CPU (для тестов и отладки).
 * `channel`: 0 — главные улицы, 1 — второстепенные, 2 — площадь. Билинейная выборка по центрам текселей.
 */
export function sampleTownSdf(plane: TownSdfPlane, x: number, z: number, channel: 0 | 1 | 2): { distance: number; coverage: number } {
    const [minX, minZ] = plane.bounds;
    const fx = (x - minX) / plane.texelSize - 0.5;
    const fz = (z - minZ) / plane.texelSize - 0.5;
    const i0 = Math.floor(fx);
    const j0 = Math.floor(fz);
    const tx = fx - i0;
    const tz = fz - j0;
    const at = (i: number, j: number): number => {
        const ci = Math.min(plane.width - 1, Math.max(0, i));
        const cj = Math.min(plane.height - 1, Math.max(0, j));
        return plane.data[(cj * plane.width + ci) * 4 + channel] / 255;
    };
    const v = (at(i0, j0) * (1 - tx) + at(i0 + 1, j0) * tx) * (1 - tz) + (at(i0, j0 + 1) * (1 - tx) + at(i0 + 1, j0 + 1) * tx) * tz;
    const distance = (v - 0.5) * 2 * plane.band;
    return { distance, coverage: Math.min(1, Math.max(0, 0.5 - distance / plane.softness)) };
}
