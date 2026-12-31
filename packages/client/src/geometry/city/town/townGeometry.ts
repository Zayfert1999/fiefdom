/** Собирает раскладку города и сохраняет центр и масштаб волны застройки. */
import type { Point, Polygon } from '@fiefdom/shared/geometry/types';
import { createSeededRandom } from '@fiefdom/shared/prng/seedRandom';
import type { CityRegion } from '../cityRegions';
import { BOARD_TILE_SIZE, signedArea } from '../../regions/regionStitch';
import { ringBounds } from '../../math/ringOverlap';
import { poleOfInaccessibility, signedDistanceToPolygon } from '../../tile/spots';
import { clamp, dist, insideStrip, lerp, pointGap, polygonCentroid, polygonEdges } from './townSpatial';
import { placeHouses } from './townHouses';
import { buildTownStreets, gateMouth, routeTownStreet } from './townStreets';
import type { TownParams, TownSquareParams } from './townParams';
import { getCityBoundary } from '../walls/wallLayout';
import type { WallParams } from '../walls/wallParams';

export interface TownSquare {
    readonly x: number;
    readonly z: number;
    readonly radius: number;
    readonly kind: 'main' | 'secondary';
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
function squareRadius(area: number, clearance: number, params: TownSquareParams, roadHalfWidth: number): number {
    const available = clearance - params.passWidth;
    const max = Math.min(available - roadHalfWidth - 0.5, available - params.approachMin,
        Math.max(available - params.approachMax, available / (1 + params.approachRatio)));
    const radius = Math.min(max, townSquareRadius(area, params));
    return radius >= Math.max(4, params.minRadius * 0.75) ? radius : 0;
}

/** Раскладка в локальных координатах исключает зависимость точности от положения на доске. */
export function layoutCityTown(region: CityRegion, params: TownParams, walls: WallParams): TownLayout {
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
        const rememberSource = (center: Point, clearance: number, radius: number, distance: number) => {
            // Главной считаем крупнейшую фактически размещённую площадь.
            const priority = radius || -1 / (1 + clearance);
            if (priority <= wavePriority) return;
            wavePriority = priority;
            wave = { center: global(center), distance };
        };
        if (!pole || pole.distance < inset + 2) {
            if (pole) rememberSource(pole.point, pole.distance, 0, 0);
            warnings.push('город слишком тесный для застройки');
            return;
        }
        const { minX, minY, maxX, maxY } = ringBounds(polygon[0]);
        const polygonBounds = [minX, minY, maxX, maxY] as const;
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
        const { approachRatio, approachMin, approachMax } = params.square;
        const passages = boundary.passages.filter(gate => gate.polygon === index).map(gate => ({ ...gate, position: local(gate.position) }));
        const clear = (a: Point, b: Point, width: number) => insideStrip(polygon, edges, a, b, walls.wall.width / 2 + width / 2) &&
            towers.every(tower => pointGap(a, b, [tower.x, tower.z]) > tower.radius + width / 2 + 0.25);
        const centroid = polygonCentroid(polygon) ?? pole.point;
        const candidates = [centroid, pole.point, ...[0.2, 0.4, 0.6, 0.8].map(t => lerp(centroid, pole.point, t))];
        for (let x = 1; x <= 5; x++) for (let z = 1; z <= 5; z++) {
            candidates.push([minX + (maxX - minX) * x / 6, minY + (maxY - minY) * z / 6]);
        }
        const mouths = passages.map(gate => gateMouth(gate, params.streets));
        const scale = Math.sqrt(area);
        const width = params.streets.mainWidth;
        const ranked = candidates.flatMap(center => {
            const clearance = towers.reduce((distance, tower) =>
                Math.min(distance, dist(center, [tower.x, tower.z]) - tower.radius - 0.25),
            signedDistanceToPolygon(center[0], center[1], polygon));
            if (clearance < inset + Math.max(2, mouths.length ? width / 2 : 0)) return [];
            const radius = squareRadius(area, clearance - inset, params.square, width / 2);
            const approach = radius ? clamp(radius * approachRatio, approachMin, approachMax) : 0;
            const reach = mouths.reduce((sum, mouth) => sum + dist(mouth, center), 0) / Math.max(1, mouths.length);
            // Радиус даёт ограниченную прибавку: небольшая площадь у центроида обычно выигрывает.
            const score = dist(center, centroid) + reach * 0.25 -
                Math.min(clearance, scale / 3) * 0.18 - (radius ? width + radius * 0.35 : 0);
            return [{ center, clearance, radius, approach, score }];
        }).sort((a, b) => a.score - b.score);
        const withSquare = ranked.filter(candidate => candidate.radius);
        const shortlist = (withSquare.length ? withSquare : ranked).slice(0, 5).map(candidate => {
            const { center, radius, approach } = candidate;
            const ring = radius ? radius + Math.max(approach, width / 2) + 0.5 : 0;
            const blocked = mouths.flatMap(mouth => {
                const length = dist(mouth, center);
                const target = lerp(center, mouth, ring / (length || 1));
                return length >= ring && clear(mouth, target, width) ? [] : [{ mouth, target }];
            });
            return { ...candidate, ring, blocked, score: candidate.score + blocked.length * width / Math.max(1, mouths.length) };
        }).sort((a, b) => a.score - b.score);
        if (shortlist.length && shortlist.every(candidate => candidate.blocked.length)) {
            // Два пробных обхода уточняют оценку центра в вогнутом городе или у отверстия.
            for (const candidate of shortlist.slice(0, 2)) {
                const { mouth, target } = candidate.blocked[0];
                const valid = (a: Point, b: Point, w: number) =>
                    pointGap(a, b, candidate.center) >= candidate.ring - 1e-5 && clear(a, b, w);
                if (routeTownStreet(mouth, target, width, valid, polygonBounds)) candidate.score -= width / mouths.length;
            }
            shortlist.sort((a, b) => a.score - b.score);
        }
        const best = shortlist[0];
        const { center, clearance, radius, approach } = best ?? { center: pole.point, clearance: pole.distance, radius: 0, approach: 0 };
        const rnd = createSeededRandom(`${region.layoutSeed}|${params.seed}|${index}`);
        const network = buildTownStreets({
            polygonBounds,
            center, radius, approach, params, rnd, warnings, gates: passages, clear,
            squareClear: (p, r) => insideStrip(polygon, edges, p, p, inset + r) &&
                towers.every(tower => dist(p, [tower.x, tower.z]) > tower.radius + inset + r + 0.25),
        });
        const localSquares = [...network.squares];
        if (radius) localSquares.unshift({ x: center[0], z: center[1], radius, kind: 'main' });
        const growth = placeHouses({ polygon, bounds: edges, towers, gates, inset, center, radius, squares: localSquares,
            streets: network.streets, params, rnd });
        rememberSource(center, clearance, radius, growth.houses.length ? growth.distance : 0);
        squares.push(...localSquares.map(square => ({ ...square, x: square.x + origin[0], z: square.z + origin[1] })));
        streets.push(...network.streets.map(street => ({ ...street, points: street.points.map(global) })));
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
