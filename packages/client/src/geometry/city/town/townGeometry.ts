/** Собирает раскладку города и сохраняет центр и масштаб волны застройки. */
import type { Point, Polygon } from '@fiefdom/shared/geometry/types';
import { createSeededRandom } from '@fiefdom/shared/prng/seedRandom';
import type { CityRegion } from '../cityRegions';
import { BOARD_TILE_SIZE, signedArea } from '../../regions/regionStitch';
import { ringBounds } from '../../math/ringOverlap';
import { poleOfInaccessibility } from '../../tile/spots';
import { clamp, insideStrip, pointGap, polygonEdges } from './townSpatial';
import { placeHouses } from './townHouses';
import { buildTownStreets } from './townStreets';
import type { TownParams, TownSquareParams } from './townParams';
import { getCityBoundary } from '../walls/wallLayout';
import { DEFAULT_WALL_PARAMS, type WallParams } from '../walls/wallParams';

export interface TownSquare {
    readonly x: number;
    readonly z: number;
    readonly radius: number;
}

export interface TownStreet {
    readonly points: readonly Point[];
    readonly width: number;
    readonly kind: 'main' | 'side';
}

export interface TownHouse {
    readonly x: number;
    readonly z: number;
    /** Поворот ширины дома вокруг вертикали (радианы, от оси x к оси z) */
    readonly yaw: number;
    readonly width: number;
    readonly depth: number;
    readonly wallHeight: number;
    readonly roofHeight: number;
    /** Смещение вершины крыши в осях дома (вдоль ширины и глубины) */
    readonly apexU: number;
    readonly apexV: number;
    /** Множитель оттенка 0.9–1.1 */
    readonly tone: number;
    /** Индекс цвета крыши 0–2 */
    readonly roof: number;
    /** Расстояние от площади, нормированное в 0–1 (порядок роста «волной») */
    readonly delay: number;
}

export interface TownLayout {
    readonly squares: readonly TownSquare[];
    readonly streets: readonly TownStreet[];
    readonly houses: readonly TownHouse[];
    readonly wave?: { readonly center: Point; readonly distance: number };
    /** Что не удалось разложить (для консоли и песочницы) */
    readonly warnings: readonly string[];
}


const TILE_AREA = BOARD_TILE_SIZE * BOARD_TILE_SIZE;

/**
 * Радиус главной площади по размеру города (без учёта свободного места вокруг центра).
 *   • город меньше `minCityArea` (в площадях тайла) — 0: площади нет;
 *   • от порога радиус равен `minRadius` и растёт вместе с размером города до `maxRadius`
 *     при `fullSizeArea` и больше. Рост идёт по корню из площади: то есть линейно по «поперечнику»
 *     города, а не по площади — иначе площадь раздувалась бы быстрее самого города.
 */
export function townSquareRadius(cityArea: number, square: TownSquareParams): number {
    if (cityArea < square.minCityArea * TILE_AREA) return 0;
    const from = Math.sqrt(square.minCityArea * TILE_AREA);
    const to = Math.sqrt(square.fullSizeArea * TILE_AREA);
    const t = to > from ? clamp((Math.sqrt(cityArea) - from) / (to - from), 0, 1) : 1;
    return square.minRadius + (square.maxRadius - square.minRadius) * t;
}


/** В пределах каждого из трёх диапазонов clamp подъезд растёт линейно. */
function squareRadius(area: number, clearance: number, params: TownSquareParams): number {
    const available = clearance - params.passWidth;
    const max = Math.min(available - params.approachMin,
        Math.max(available - params.approachMax, available / (1 + params.approachRatio)));
    const radius = Math.min(max, townSquareRadius(area, params));
    return radius >= Math.max(4, params.minRadius * 0.75) ? radius : 0;
}

/** Раскладка в локальных координатах исключает зависимость точности от положения на доске. */
export function layoutCityTown(region: CityRegion, params: TownParams, walls: WallParams = DEFAULT_WALL_PARAMS): TownLayout {
    const squares: TownSquare[] = [];
    const streets: TownStreet[] = [];
    const houses: TownHouse[] = [];
    let wave: TownLayout['wave'];
    let wavePriority = -Infinity;
    const boundary = getCityBoundary(region, walls);
    const warnings = [...boundary.warnings];

    region.polygons.forEach((world, index) => {
        if (!world[0] || world[0].length < 3) return;
        const origin = world[0][0];
        const local = ([x, z]: Point): Point => [x - origin[0], z - origin[1]];
        const global = ([x, z]: Point): Point => [x + origin[0], z + origin[1]];
        const polygon: Polygon = world.map(ring => ring.map(local));
        const edges = polygonEdges(polygon);
        const area = polygon.reduce((sum, ring, i) => sum + (i ? -1 : 1) * Math.abs(signedArea(ring)), 0);
        const inset = Math.max(params.edgeInset, walls.wall.width / 2);
        const pole = poleOfInaccessibility(polygon, 0.5, 0);
        const rememberSource = (radius: number, distance: number) => {
            if (!pole) return;
            // Главной считаем крупнейшую фактически размещённую площадь.
            // У тесного города остаётся уже найденный центр застройки (Polylabel).
            const priority = radius || -1 / (1 + pole.distance);
            if (priority <= wavePriority) return;
            wavePriority = priority;
            wave = { center: global(pole.point), distance };
        };
        if (!pole || pole.distance < inset + 2) {
            rememberSource(0, 0);
            warnings.push('город слишком тесный для застройки');
            return;
        }
        const { minX, minY, maxX, maxY } = ringBounds(polygon[0]);
        const towers = boundary.towers.filter(tower => {
            const [x, z] = local([tower.x, tower.z]);
            return x + tower.radius >= minX && z + tower.radius >= minY && x - tower.radius <= maxX && z - tower.radius <= maxY;
        }).map(tower => {
            const [x, z] = local([tower.x, tower.z]);
            return { ...tower, x, z };
        });
        const gates = boundary.gates.map(gate => {
            const [cx, cz] = local([gate.cx, gate.cz]);
            return { ...gate, cx, cz };
        });
        const center = pole.point;
        const clearance = towers.reduce((distance, tower) =>
            Math.min(distance, Math.hypot(center[0] - tower.x, center[1] - tower.z) - tower.radius), pole.distance);
        const radius = squareRadius(area, clearance - inset, params.square);
        const { approachRatio, approachMin, approachMax } = params.square;
        const approach = radius ? clamp(radius * approachRatio, approachMin, approachMax) : 0;
        const rnd = createSeededRandom(`${region.layoutSeed}|${params.seed}|${index}`);
        const localStreets = buildTownStreets({
            polygonBounds: [minX, minY, maxX, maxY],
            center, radius, approach, params, rnd, warnings,
            gates: boundary.passages.filter(gate => gate.polygon === index).map(gate => ({ ...gate, position: local(gate.position) })),
            clear: (a, b, width) => insideStrip(polygon, edges, a, b, walls.wall.width / 2 + width / 2) &&
                towers.every(tower => pointGap(a, b, [tower.x, tower.z]) > tower.radius + width / 2 + 0.25),
        });
        const growth = placeHouses({ polygon, bounds: edges, towers, gates, inset, center, radius, streets: localStreets, params, rnd });
        rememberSource(radius, growth.houses.length ? growth.distance : 0);
        if (radius) squares.push({ x: center[0] + origin[0], z: center[1] + origin[1], radius });
        streets.push(...localStreets.map(street => ({ ...street, points: street.points.map(global) })));
        houses.push(...growth.houses.map(house => ({ ...house, x: house.x + origin[0], z: house.z + origin[1] })));
    });

    if (wave && wave.distance === 0) {
        const [x, z] = wave.center;
        // Без домов нормируем фронт по фактическому краю города.
        let distance = 1;
        for (const polygon of region.polygons) {
            for (const [px, pz] of polygon[0]) distance = Math.max(distance, Math.hypot(px - x, pz - z));
        }
        wave = { center: wave.center, distance };
    }
    return { squares, streets, houses, warnings, wave };
}
