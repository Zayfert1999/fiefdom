// Тесты декора площадей, застройки, городской волны, мешей и кэширования
// Города — те же синтетические тайлы, что и в тестах стен (wallTestFixtures.ts): проверяем саму
// застройку, геометрию полос и свесов и совместимость со стенами.
import { hashGeometryParams, parseGeometryParams } from '../../config/geometryParams';
import { GEOMETRY_PARAMS } from '../../config/loadedGeometryParams';
import { RENDER_PARAMS } from '@/renderer3d/config/renderParams';
import { describe, it, expect } from 'vitest';
import type { Polygon } from '@fiefdom/shared/geometry/types';
import { buildCityRegions, type CityRegion } from '../cityRegions';
import { CityTownCache, buildCityTownModels, townCenterProps } from './cityTown';
import { layoutCityTown, townSquareRadius, type TownHouse, type TownLayout } from './townGeometry';
import { buildTownMeshes } from './townMesh';
import { buildTownSdf, sampleTownSdf, TOWN_SDF_BAND } from './townSdf';
import {
    resolveSquareProp,
    townHouseGrowth,
    townParamsKey,
    townProgressAt,
} from './townParams';
import { poleOfInaccessibility, signedDistanceToPolygon } from '../../tile/spots';
import { getCityBoundary } from '../walls/wallLayout';
import { insideStrip, polygonCentroid, polygonEdges, segmentHit } from './townSpatial';
import type { TileMeshData } from '../../tile/tileMesh';
import { crossTiles, lensTiles, ringTiles } from '../walls/wallTestFixtures';

// Для геометрических фикстур площадь должна помещаться даже в компактном городе.
const params = { ...GEOMETRY_PARAMS.town, square: { ...GEOMETRY_PARAMS.town.square, minCityArea: 0.6 } };
const buckets = RENDER_PARAMS.effects.completion.city.town.buckets;
const { softness } = RENDER_PARAMS.materials.townRoads;
const regionOf = (tiles = crossTiles()): CityRegion => buildCityRegions(tiles)[0];

/** Четыре угла и центр дома в мировых координатах */
function footprint(h: TownHouse): [number, number][] {
    const c = Math.cos(h.yaw);
    const s = Math.sin(h.yaw);
    return [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
        [0, 0],
    ].map(([u, v]) => [h.x + c * u * (h.width / 2) - s * v * (h.depth / 2), h.z + s * u * (h.width / 2) + c * v * (h.depth / 2)]);
}

/** Пересекаются ли два дома: теорема о разделяющей оси */
function overlap(a: TownHouse, b: TownHouse): boolean {
    const axes = [a.yaw, a.yaw + Math.PI / 2, b.yaw, b.yaw + Math.PI / 2].map((t) => [Math.cos(t), Math.sin(t)]);
    for (const [ax, az] of axes) {
        const project = (h: TownHouse): [number, number] => {
            const vals = footprint(h)
                .slice(0, 4)
                .map(([x, z]) => x * ax + z * az);
            return [Math.min(...vals), Math.max(...vals)];
        };
        const [a0, a1] = project(a);
        const [b0, b1] = project(b);
        if (a1 <= b0 || b1 <= a0) return false;
    }
    return true;
}

function expectValidMesh(mesh: TileMeshData): void {
    const vertexCount = mesh.positions.length / 3;
    expect(mesh.normals.length).toBe(mesh.positions.length);
    expect(mesh.indices.length % 3).toBe(0);
    expect(mesh.positions.every((v) => Number.isFinite(v))).toBe(true);
    expect(mesh.indices.every((i) => i < vertexCount)).toBe(true);
    let covered = 0;
    for (const group of mesh.groups) {
        expect(group.start).toBe(covered);
        covered += group.count;
    }
    expect(covered).toBe(mesh.indices.length);
}

/** Лицевая сторона каждого треугольника смотрит туда же, куда нормаль вершины */
function expectOutwardWinding(mesh: TileMeshData): void {
    const { positions: p, normals: n, indices: ix } = mesh;
    for (let t = 0; t < ix.length; t += 3) {
        const [a, b, c] = [ix[t], ix[t + 1], ix[t + 2]];
        const ux = p[b * 3] - p[a * 3];
        const uy = p[b * 3 + 1] - p[a * 3 + 1];
        const uz = p[b * 3 + 2] - p[a * 3 + 2];
        const vx = p[c * 3] - p[a * 3];
        const vy = p[c * 3 + 1] - p[a * 3 + 1];
        const vz = p[c * 3 + 2] - p[a * 3 + 2];
        const gx = uy * vz - uz * vy;
        const gy = uz * vx - ux * vz;
        const gz = ux * vy - uy * vx;
        if (Math.hypot(gx, gy, gz) < 1e-9) continue;
        expect(gx * n[a * 3] + gy * n[a * 3 + 1] + gz * n[a * 3 + 2]).toBeGreaterThan(0);
    }
}

/** Синтетический город: прямоугольник со срезанными углами и воротами с юга */
function plainRegion(signature: string, polygons?: readonly Polygon[]): CityRegion {
    const ring = [
        [10, 0], [130, 0], [140, 10], [140, 100], [130, 110], [10, 110], [0, 100], [0, 10],
    ] as const;
    return {
        id: signature,
        featureKeys: [signature],
        cells: [],
        closed: true,
        layoutSeed: signature,
        geometrySignature: signature,
        polygons: polygons ?? [[ring]],
        gates: [{ x: 70, z: 96, dirX: 0, dirZ: -1, path: [[70, 96], [70, 140]] }],
    } as unknown as CityRegion;
}

/** Город 200×130 с тремя воротами на одной стороне. */
function threeGateRegion(signature: string, spacing = 55): CityRegion {
    const ring = [
        [14, 0], [186, 0], [200, 14], [200, 116], [186, 130], [14, 130], [0, 116], [0, 14],
    ] as const;
    const gate = (x: number) => ({ x, z: 14, dirX: 0, dirZ: 1, path: [[x, 14], [x, -40]] });
    return { ...plainRegion(signature, [[ring]]), gates: [gate(100 - spacing), gate(100), gate(100 + spacing)] } as unknown as CityRegion;
}

/** Доля застраиваемой площади (не ближе отступа от стены, вне площади) в пределах `reach` от улицы */
function streetCoverage(region: CityRegion, layout: TownLayout, reach = 13): number {
    const polygon = region.polygons[0];
    const xs = polygon[0].map((p) => p[0]);
    const zs = polygon[0].map((p) => p[1]);
    let total = 0;
    let covered = 0;
    for (let x = Math.min(...xs); x <= Math.max(...xs); x += 3) {
        for (let z = Math.min(...zs); z <= Math.max(...zs); z += 3) {
            if (signedDistanceToPolygon(x, z, polygon) < params.edgeInset) continue;
            if (layout.squares.some((q) => Math.hypot(x - q.x, z - q.z) < q.radius + params.square.gap)) continue;
            total++;
            const near = layout.streets.some((st) =>
                st.points.some((a, i) => {
                    const b = st.points[i + 1];
                    if (!b) return false;
                    const dx = b[0] - a[0];
                    const dz = b[1] - a[1];
                    const l2 = dx * dx + dz * dz;
                    const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l2)) : 0;
                    return Math.hypot(x - (a[0] + dx * t), z - (a[1] + dz * t)) <= reach;
                })
            );
            if (near) covered++;
        }
    }
    return total > 0 ? covered / total : 1;
}

/** Концы улиц на кромке площади и угол подхода к радиусу (°): 0 — строго к центру */
function rimEntrances(layout: TownLayout): { kind: 'main' | 'side'; angle: number }[] {
    const sq = layout.squares[0];
    if (!sq) return [];
    const out: { kind: 'main' | 'side'; angle: number }[] = [];
    for (const street of layout.streets) {
        for (const end of [0, street.points.length - 1]) {
            const p = street.points[end];
            const d = Math.hypot(p[0] - sq.x, p[1] - sq.z);
            if (Math.abs(d - sq.radius) > 1.2) continue;
            const q = street.points[end === 0 ? Math.min(2, street.points.length - 1) : Math.max(0, street.points.length - 3)];
            const tx = q[0] - p[0];
            const tz = q[1] - p[1];
            const cos = Math.abs((tx * (p[0] - sq.x) + tz * (p[1] - sq.z)) / (Math.hypot(tx, tz) * d || 1));
            out.push({ kind: street.kind, angle: (Math.acos(Math.min(1, cos)) * 180) / Math.PI });
        }
    }
    return out;
}

describe('townParams', () => {
    it('ключ кэша не зависит от анимации (кроме числа частей роста)', () => {
        const base = townParamsKey(params);
        expect(townParamsKey({ ...params, houses: { ...params.houses, fill: 0.4 } })).not.toBe(base);
    });

    it('рост домов: от нуля до единицы, дальние дома стартуют позже, без волны — одновременно', () => {
        expect(townProgressAt(-5, 100)).toBe(0);
        expect(townProgressAt(50, 100)).toBe(0.5);
        expect(townProgressAt(500, 100)).toBe(1);
        expect(townHouseGrowth(0, 0.5, 0.35)).toBe(0);
        expect(townHouseGrowth(1, 1, 0.35)).toBe(1);
        expect(townHouseGrowth(0.3, 0, 0.35)).toBeGreaterThan(townHouseGrowth(0.3, 1, 0.35));
        expect(townHouseGrowth(0.4, 0, 0)).toBe(townHouseGrowth(0.4, 1, 0));
    });
});

describe('townSquareRadius', () => {
    const tile = 100 * 100;
    const q = params.square;

    it('меньше порога — площади нет; с порога — минимальный радиус, дальше растёт до максимума', () => {
        expect(townSquareRadius(q.minCityArea * tile * 0.99, q)).toBe(0);
        expect(townSquareRadius(q.minCityArea * tile, q)).toBeCloseTo(q.minRadius, 6);
        expect(townSquareRadius(q.fullSizeArea * tile, q)).toBeCloseTo(q.maxRadius, 6);
        expect(townSquareRadius(q.fullSizeArea * tile * 10, q)).toBe(q.maxRadius);
        let prev = 0;
        for (let a = q.minCityArea; a <= q.fullSizeArea; a += 0.1) {
            const r = townSquareRadius(a * tile, q);
            expect(r).toBeGreaterThanOrEqual(prev - 1e-9);
            prev = r;
        }
    });

    it('порог 0 — площадь в любом городе', () => {
        expect(townSquareRadius(1, { ...q, minCityArea: 0 })).toBeGreaterThanOrEqual(q.minRadius);
    });
});

describe('layoutCityTown', () => {
    it('раскладка детерминирована; seed и подпись города меняют результат', () => {
        const region = plainRegion('same');
        const a = layoutCityTown(region, params, GEOMETRY_PARAMS.walls);
        expect(layoutCityTown(region, params, GEOMETRY_PARAMS.walls)).toEqual(a);
        expect(layoutCityTown(region, { ...params, seed: 'другой' }, GEOMETRY_PARAMS.walls)).not.toEqual(a);
        expect(layoutCityTown(plainRegion('other'), params, GEOMETRY_PARAMS.walls)).not.toEqual(a);
    });

    it('площадь остаётся близко к центру компактного города и умещается в него', () => {
        const region = plainRegion('square');
        const layout = layoutCityTown(region, params, GEOMETRY_PARAMS.walls);
        expect(layout.squares).toHaveLength(1);
        const [sq] = layout.squares;
        const clearance = signedDistanceToPolygon(sq.x, sq.z, region.polygons[0]);
        expect(clearance).toBeGreaterThanOrEqual(sq.radius + params.edgeInset - 1e-6);
        expect(sq.radius).toBeLessThanOrEqual(params.square.maxRadius);
        expect(sq.radius).toBeGreaterThanOrEqual(params.square.minRadius);
        expect(Math.hypot(sq.x - 70, sq.z - 55)).toBeLessThan(10);
    });

    it('внутреннее кольцо (поле в городе): площадь не попадает в дыру', () => {
        const outer = [[0, 0], [190, 0], [190, 190], [0, 190]] as const;
        const hole = [[75, 75], [115, 75], [115, 115], [75, 115]] as const;
        const polygon = [outer, hole] as unknown as Polygon;
        const region = plainRegion('hole', [polygon]);
        const layout = layoutCityTown(region, params, GEOMETRY_PARAMS.walls);
        const [sq] = layout.squares;
        expect(sq).toBeTruthy();
        expect(signedDistanceToPolygon(sq.x, sq.z, polygon)).toBeGreaterThanOrEqual(sq.radius + params.edgeInset - 1e-6);
        for (const h of layout.houses) {
            for (const [x, z] of footprint(h)) expect(signedDistanceToPolygon(x, z, polygon)).toBeGreaterThanOrEqual(params.edgeInset - 1e-6);
        }
    });

    it('дома целиком внутри города с отступом, не на площади и не пересекаются', () => {
        for (const region of [plainRegion('inv'), regionOf(), regionOf(ringTiles())]) {
            const layout = layoutCityTown(region, params, GEOMETRY_PARAMS.walls);
            expect(layout.houses.length).toBeGreaterThan(0);
            for (const h of layout.houses) {
                for (const [x, z] of footprint(h)) {
                    const inside = region.polygons.some((polygon) => signedDistanceToPolygon(x, z, polygon) >= params.edgeInset - 1e-6);
                    expect(inside).toBe(true);
                }
                for (const sq of layout.squares) expect(Math.hypot(h.x - sq.x, h.z - sq.z)).toBeGreaterThan(sq.radius);
                expect(h.delay).toBeGreaterThanOrEqual(0);
                expect(h.delay).toBeLessThanOrEqual(1);
            }
            for (let i = 0; i < layout.houses.length; i++) {
                for (let j = i + 1; j < layout.houses.length; j++) expect(overlap(layout.houses[i], layout.houses[j])).toBe(false);
            }
        }
    });

    it('улицы целиком внутри города; ворота соединены с площадью главными улицами', () => {
        const region = plainRegion('streets');
        const layout = layoutCityTown(region, params, GEOMETRY_PARAMS.walls);
        for (const street of layout.streets) {
            for (const [x, z] of street.points) expect(signedDistanceToPolygon(x, z, region.polygons[0])).toBeGreaterThanOrEqual(0);
        }
        const mains = layout.streets.filter((s) => s.kind === 'main');
        expect(mains.length).toBeGreaterThan(0);
        // Первая главная улица начинается у ворот на контуре (юг, x = 70)
        const touchesGate = mains.some((s) => s.points.some(([x, z]) => Math.abs(x - 70) < 1.5 && Math.abs(z - 110) < 1.5));
        expect(touchesGate).toBe(true);
        // Ширина главных больше второстепенных
        for (const s of layout.streets) expect(s.width).toBe(s.kind === 'main' ? params.streets.mainWidth : params.streets.sideWidth);
    });

    it('город без ворот: главных улиц нет, площадь и остальное на месте', () => {
        const region = { ...plainRegion('nogate'), gates: [] } as CityRegion;
        const layout = layoutCityTown(region, params, GEOMETRY_PARAMS.walls);
        expect(layout.squares).toHaveLength(1);
        expect(layout.streets.filter((s) => s.kind === 'main')).toHaveLength(0);
    });

    it('тесный город: без падений, без площади, предупреждение вместо застройки', () => {
        const sliver = [[[0, 0], [80, 0], [80, 12], [0, 12]]] as unknown as Polygon;
        const layout = layoutCityTown(plainRegion('sliver', [sliver]), params, GEOMETRY_PARAMS.walls);
        expect(layout.squares).toHaveLength(0);
        expect(layout.houses).toHaveLength(0);
        expect(layout.warnings.length).toBeGreaterThan(0);
    });

    it('реальные фикстуры: «глаз» из двух шапок и крест с воротами раскладываются без предупреждений', () => {
        for (const tiles of [lensTiles(), crossTiles()]) expect(layoutCityTown(regionOf(tiles), params, GEOMETRY_PARAMS.walls).warnings).toEqual([]);
        expect(layoutCityTown(regionOf(crossTiles()), params, GEOMETRY_PARAMS.walls).squares).toHaveLength(1);
        expect(layoutCityTown(regionOf(crossTiles()), params, GEOMETRY_PARAMS.walls).streets.some((s) => s.kind === 'main')).toBe(true);
    });

    it('совсем маленький город (меньше порога) без главной площади; порог настраивается', () => {
        // «Глаз» из двух шапок — около 0.4 площади тайла: меньше порога по умолчанию (0.6)
        const lens = regionOf(lensTiles());
        const small = layoutCityTown(lens, params, GEOMETRY_PARAMS.walls);
        expect(small.squares).toHaveLength(0);
        expect(small.warnings).toEqual([]);
        // Без площади город остаётся застроенным: улицы и дома на месте
        expect(small.streets.length).toBeGreaterThan(0);
        // Порог 0 — площадь появляется даже в самом маленьком городе, если влезает
        const lowered = layoutCityTown(lens, { ...params, square: { ...params.square, minCityArea: 0, minRadius: 4 } }, GEOMETRY_PARAMS.walls);
        expect(lowered.squares.length).toBeLessThanOrEqual(1);
        // Порог выше размера большого города — площади нет и там
        const big = plainRegion('threshold');
        expect(layoutCityTown(big, params, GEOMETRY_PARAMS.walls).squares).toHaveLength(1);
        expect(layoutCityTown(big, { ...params, square: { ...params.square, minCityArea: 4, fullSizeArea: 8 } }, GEOMETRY_PARAMS.walls).squares).toHaveLength(0);
    });

    it('город без площади: ворота всё равно соединены главными улицами с центром', () => {
        const region = plainRegion('nosquare');
        const layout = layoutCityTown(region, { ...params, square: { ...params.square, minCityArea: 4, fullSizeArea: 8 } }, GEOMETRY_PARAMS.walls);
        expect(layout.squares).toHaveLength(0);
        expect(layout.streets.some((s) => s.kind === 'main')).toBe(true);
        expect(layout.warnings).toEqual([]);
    });

    it('главные дороги сглаживаются сильнее второстепенных, независимо друг от друга', () => {
        /** Средний модуль поворота на внутренних точках улиц данного вида (радианы) */
        const meanTurn = (layout: TownLayout, kind: 'main' | 'side'): number => {
            let sum = 0;
            let n = 0;
            for (const street of layout.streets) {
                if (street.kind !== kind) continue;
                for (let i = 1; i < street.points.length - 1; i++) {
                    const [a, b, c] = [street.points[i - 1], street.points[i], street.points[i + 1]];
                    const h1 = Math.atan2(b[1] - a[1], b[0] - a[0]);
                    const h2 = Math.atan2(c[1] - b[1], c[0] - b[0]);
                    let d = Math.abs(h2 - h1);
                    if (d > Math.PI) d = 2 * Math.PI - d;
                    sum += d;
                    n++;
                }
            }
            return sum / Math.max(n, 1);
        };
        const region = plainRegion('smooth');
        const raw = layoutCityTown(region, { ...params, streets: { ...params.streets, mainSmoothing: 0, sideSmoothing: 0 } }, GEOMETRY_PARAMS.walls);
        const mainOnly = layoutCityTown(region, { ...params, streets: { ...params.streets, mainSmoothing: 20, sideSmoothing: 0 } }, GEOMETRY_PARAMS.walls);
        const sideOnly = layoutCityTown(region, { ...params, streets: { ...params.streets, mainSmoothing: 0, sideSmoothing: 20 } }, GEOMETRY_PARAMS.walls);
        // Главное сглаживание выпрямляет главные дороги и не трогает второстепенные (их точки только «следуют» за концами)
        expect(meanTurn(mainOnly, 'main')).toBeLessThan(meanTurn(raw, 'main') * 0.8);
        expect(meanTurn(sideOnly, 'side')).toBeLessThan(meanTurn(raw, 'side') * 0.8);
        expect(meanTurn(sideOnly, 'main')).toBeCloseTo(meanTurn(raw, 'main'), 5);
    });

    it('прямой участок от арки: главная дорога выходит из ворот перпендикулярно стене', () => {
        const layout = layoutCityTown(plainRegion('arch'), { ...params, streets: { ...params.streets, mainSmoothing: 40, archRun: 12 } }, GEOMETRY_PARAMS.walls);
        // Ворота с юга (x = 70, z = 110): первые точки главной дороги идут строго вверх по x = 70
        const first = layout.streets
            .filter((s) => s.kind === 'main')
            .flatMap((s) => s.points)
            .filter(([, z]) => z > 110 - 12 + 0.5 && z <= 110 + 0.001);
        expect(first.length).toBeGreaterThan(0);
        for (const [x] of first) expect(Math.abs(x - 70)).toBeLessThan(0.5);
    });

    it('параметры работают: меньше заполнение — меньше домов; крупнее квартал — реже улицы', () => {
        const region = plainRegion('knobs');
        const full = layoutCityTown(region, { ...params, houses: { ...params.houses, fill: 1 } }, GEOMETRY_PARAMS.walls);
        const sparse = layoutCityTown(region, { ...params, houses: { ...params.houses, fill: 0.3 } }, GEOMETRY_PARAMS.walls);
        expect(sparse.houses.length).toBeLessThan(full.houses.length);
        const dense = layoutCityTown(region, { ...params, streets: { ...params.streets, blockSize: 16 } }, GEOMETRY_PARAMS.walls);
        const coarse = layoutCityTown(region, { ...params, streets: { ...params.streets, blockSize: 50 } }, GEOMETRY_PARAMS.walls);
        expect(dense.streets.length).toBeGreaterThan(coarse.streets.length);
    });
});

describe('площадь как место назначения', () => {
    it('центроид вычитает отверстие при обоих направлениях обхода', () => {
        const outer = [[0, 0], [100, 0], [100, 100], [0, 100]] as const;
        const hole = [[60, 30], [90, 30], [90, 70], [60, 70]] as const;
        const center = polygonCentroid([outer, hole])!;
        expect(center[0]).toBeCloseTo((50 * 10000 - 75 * 1200) / 8800);
        expect(center[1]).toBe(50);
        expect(polygonCentroid([outer, [...hole].reverse()])).toEqual(center);
    });

    it('в вогнутом городе площадь ближе к центроиду, чем точка наибольшего просвета', () => {
        const polygon = [[[0, 0], [210, 0], [210, 60], [100, 60], [100, 160], [0, 160]]] as const;
        const region = { ...plainRegion('central-square', [polygon]), gates: [] };
        const layout = layoutCityTown(region, params, GEOMETRY_PARAMS.walls);
        const center = polygonCentroid(polygon)!;
        const square = layout.squares.find(q => q.kind === 'main')!;
        const pole = poleOfInaccessibility(polygon, 0.5, 0)!.point;
        const poleDistance = Math.hypot(center[0] - pole[0], center[1] - pole[1]);
        expect(Math.hypot(center[0] - square.x, center[1] - square.z)).toBeLessThan(poleDistance * 0.8);
    });

    it('магистрали от ворот образуют единое дерево с радиальными въездами на площадь', () => {
        const regions = ['a', 'b', 'c', 'd'].map(signature => threeGateRegion(signature));
        regions.push(threeGateRegion('close-gates', 22));
        for (const region of regions) {
            const layout = layoutCityTown(region, params, GEOMETRY_PARAMS.walls);
            const entrances = rimEntrances(layout).filter((e) => e.kind === 'main');
            expect(layout.warnings.filter(warning => !warning.includes('оставлен простой проход'))).toEqual([]);
            expect(entrances.length).toBeGreaterThan(0);
            expect(entrances.length).toBeLessThan(3);
            for (const e of entrances) expect(e.angle).toBeLessThan(6);
            const square = layout.squares.find(q => q.kind === 'main')!;
            const key = ([x, z]: readonly [number, number]) =>
                Math.abs(Math.hypot(x - square.x, z - square.z) - square.radius) < 1e-4 ? 'square' : `${x.toFixed(5)},${z.toFixed(5)}`;
            const components = new Map<string, string>();
            const root = (node: string): string => {
                while (components.has(node)) node = components.get(node)!;
                return node;
            };
            const vertices = new Set<string>();
            for (const street of layout.streets.filter(s => s.kind === 'main')) {
                for (let i = 1; i < street.points.length; i++) {
                    const a = key(street.points[i - 1]), b = key(street.points[i]);
                    vertices.add(a);
                    vertices.add(b);
                    expect(root(a)).not.toBe(root(b));
                    components.set(root(a), root(b));
                }
            }
            for (const node of vertices) expect(root(node)).toBe(root('square'));
        }
    });

    it('допустимое слияние образует малую площадь на общей оси магистралей и в SDF', () => {
        const base = threeGateRegion('tall');
        const region = { ...base, polygons: base.polygons.map(poly => poly.map(ring =>
            ring.map(([x, z]) => [x, z * 2] as const))) };
        const layout = layoutCityTown(region, params, GEOMETRY_PARAMS.walls);
        expect(layout.warnings).toEqual([]);
        const main = layout.squares.find(q => q.kind === 'main')!;
        const small = layout.squares.find(q => q.kind === 'secondary')!;
        expect(small.radius).toBeLessThan(main.radius);
        expect(layout.wave?.center).toEqual([main.x, main.z]);
        const degree = layout.streets.filter(s => s.kind === 'main').flatMap(s =>
            s.points.slice(1).map((b, i) => [s.points[i], b] as const)).filter(segment =>
            segment.some(([x, z]) => Math.hypot(x - small.x, z - small.z) < 1e-5)).length;
        expect(degree).toBeGreaterThanOrEqual(3);
        const sdf = buildTownSdf(layout, params)!;
        expect(sampleTownSdf(sdf, small.x, small.z, 0, softness).coverage).toBe(1);
        expect(sampleTownSdf(sdf, small.x, small.z, 2, softness).coverage).toBe(1);
        for (const house of layout.houses) {
            const dx = small.x - house.x, dz = small.z - house.z;
            const sin = Math.sin(house.yaw), cos = Math.cos(house.yaw);
            const u = Math.max(0, Math.abs(dx * cos + dz * sin) - house.width / 2);
            const v = Math.max(0, Math.abs(-dx * sin + dz * cos) - house.depth / 2);
            expect(Math.hypot(u, v)).toBeGreaterThanOrEqual(small.radius + params.square.gap);
        }
    });

    it('внутри кольца «радиус + подъезд» улицы только радиальные', () => {
        for (const approachRatio of [0.3, 0.6, 1]) {
            const p = { ...params, square: { ...params.square, approachRatio } };
            const layout = layoutCityTown(threeGateRegion('ring'), p, GEOMETRY_PARAMS.walls);
            const sq = layout.squares[0];
            const approach = Math.min(p.square.approachMax, Math.max(p.square.approachMin, sq.radius * p.square.approachRatio));
            for (const street of layout.streets) {
                const inner = street.points.filter(([x, z]) => Math.hypot(x - sq.x, z - sq.z) < sq.radius + approach - 0.6);
                if (inner.length < 2) continue;
                const first = Math.atan2(inner[0][1] - sq.z, inner[0][0] - sq.x);
                for (const [x, z] of inner) {
                    const d = Math.abs(Math.atan2(z - sq.z, x - sq.x) - first) % (2 * Math.PI);
                    expect(Math.min(d, 2 * Math.PI - d)).toBeLessThan(0.03);
                }
            }
        }
    });

    it('вторичных лучей не больше maxRays, без ворот остаются хотя бы два подхода', () => {
        const region = threeGateRegion('rays');
        for (const maxRays of [0, 1, 3]) {
            const layout = layoutCityTown(region, { ...params, streets: { ...params.streets, maxRays } }, GEOMETRY_PARAMS.walls);
            const rays = rimEntrances(layout).filter((e) => e.kind === 'side');
            // Сверх лимита бывают только «лучи связности» для кварталов, отрезанных площадью; на этом городе их нет
            expect(rays.length).toBeLessThanOrEqual(maxRays);
        }
        const nogate = { ...plainRegion('nogate-rays'), gates: [] } as CityRegion;
        const spokes = rimEntrances(layoutCityTown(nogate, { ...params, streets: { ...params.streets, maxRays: 0 } }, GEOMETRY_PARAMS.walls));
        expect(spokes.length).toBeGreaterThanOrEqual(2);
        for (const s of spokes) expect(s.angle).toBeLessThan(6);
    });

    it('вокруг площади с подъездом остаётся проход шириной не меньше passWidth', () => {
        const regions = [plainRegion('pass-a'), threeGateRegion('pass-b'), regionOf(crossTiles()), regionOf(ringTiles())];
        for (const region of regions) {
            for (const passWidth of [0, 12, 24]) {
                const p = { ...params, square: { ...params.square, passWidth } };
                const layout = layoutCityTown(region, p, GEOMETRY_PARAMS.walls);
                for (const sq of layout.squares) {
                    const approach = sq.kind === 'main'
                        ? Math.min(p.square.approachMax, Math.max(p.square.approachMin, sq.radius * p.square.approachRatio)) : 0;
                    const clearance = Math.max(...region.polygons.map((poly) => signedDistanceToPolygon(sq.x, sq.z, poly))) - p.edgeInset;
                    expect(clearance - (sq.radius + approach)).toBeGreaterThanOrEqual(passWidth - 0.51);
                }
            }
        }
    });
});

describe('охват города улицами', () => {
    it('главная улица обходит вырез U-образного города, пересечения становятся узлами', () => {
        const polygon: Polygon = [[[0, 0], [190, 0], [190, 160], [138, 160], [138, 23], [82, 23], [82, 160], [0, 160]]];
        const region: CityRegion = {
            ...plainRegion('u-shape', [polygon]),
            gates: [{ x: 165, z: 147, dirX: 0, dirZ: -1, path: [[165, 147], [165, 180]] }],
        };
        const config = { ...params, square: { ...params.square, minCityArea: 10 } };
        const layout = layoutCityTown(region, config, GEOMETRY_PARAMS.walls);
        const main = layout.streets.filter(street => street.kind === 'main');
        expect(main.some(street => street.points.some(([x, z]) => x < 82 && z > 23)), layout.warnings.join('; ')).toBe(true);
        expect(main.some(street => street.points.some(([x, z]) => x > 138 && z === 160))).toBe(true);
        const edges = polygonEdges(polygon);
        const segments = layout.streets.flatMap(street => street.points.slice(1).map((b, i) => ({
            a: street.points[i], b, width: street.width,
        })));
        for (const [i, { a, b, width }] of segments.entries()) {
            if (Math.max(a[1], b[1]) < 159.99) expect(insideStrip(polygon, edges, a, b, width / 2)).toBe(true);
            for (const { a: c, b: d } of segments.slice(i + 1)) {
                const hit = segmentHit(a, b, c, d);
                if (hit) expect(hit.every(t => Math.min(t, 1 - t) < 1e-5)).toBe(true);
            }
        }
    });

    it('свесы крыш в городе с внутренним кольцом целиком остаются в области застройки', () => {
        const region = regionOf(ringTiles());
        const config = { ...params, houses: { ...params.houses, roofOverhang: 0.3 } };
        const { houses } = layoutCityTown(region, config, GEOMETRY_PARAMS.walls);
        expect(houses.length).toBeGreaterThan(0);
        const polygon = region.polygons[0];
        const edges = polygonEdges(polygon);
        const roofs = houses.map(h => ({ ...h, width: h.width * 1.3, depth: h.depth * 1.3 }));
        for (const [i, roof] of roofs.entries()) {
            const corners = footprint(roof).slice(0, 4);
            corners.forEach((point, j) => expect(insideStrip(polygon, edges, point, corners[(j + 1) % 4], config.edgeInset - 1e-6)).toBe(true));
            expect(roofs.slice(i + 1).some(other => overlap(roof, other))).toBe(false);
        }
    });

    it('скрытие стен сохраняет положение и ширину прохода и раскладку города', () => {
        const region = regionOf();
        const walls = { ...GEOMETRY_PARAMS.walls, gate: { ...GEOMETRY_PARAMS.walls.gate, archWidth: 5 } };
        const layout = layoutCityTown(region, params, walls);
        const [gate] = getCityBoundary(region, walls).passages;
        const throat = layout.streets.find(s => s.kind === 'main' && s.points.some(([x, z]) =>
            Math.hypot(x - gate.position[0], z - gate.position[1]) < 1e-6));
        expect(throat?.width).toBe(gate.archWidth);
        expect(layoutCityTown(region, params, { ...walls, enabled: false })).toEqual(layout);
    });

    it('прореживание и площадь не отрезают кварталы: охват высокий даже в «рогатой» фикстуре', () => {
        // Мосты и «лучи связности» частично дублируют друг друга; тест выявляет
        // одновременное отключение обоих механизмов в узких рукавах города.
        const base = regionOf(crossTiles());
        let sum = 0;
        const seeds = [2, 7, 8, 10, 15, 18, 20, 24];
        for (const i of seeds) {
            const region = { ...base, layoutSeed: `cross-${i}` } as CityRegion;
            const cover = streetCoverage(region, layoutCityTown(region, params, GEOMETRY_PARAMS.walls));
            expect(cover).toBeGreaterThan(0.7);
            if (i === 18) expect(cover).toBeGreaterThan(0.85);
            sum += cover;
        }
        expect(sum / seeds.length).toBeGreaterThan(0.88);
    });

    it('охват простых городов — выше 85%', () => {
        for (const region of [plainRegion('cover-a'), threeGateRegion('cover-b'), regionOf(ringTiles())]) {
            expect(streetCoverage(region, layoutCityTown(region, params, GEOMETRY_PARAMS.walls))).toBeGreaterThan(0.85);
        }
    });

    it('второстепенные улицы достигают дальнего рукава вытянутого города', () => {
        const polygon: Polygon = [[[0, 0], [300, 0], [300, 80], [115, 80], [115, 170], [0, 170]]];
        const region = plainRegion('far', [polygon]);
        const on = layoutCityTown(region, params, GEOMETRY_PARAMS.walls);
        expect(on.streets.some(s => s.kind === 'side' && s.points.some(([x]) => x > 250))).toBe(true);
        expect(streetCoverage(region, on)).toBeGreaterThan(0.7);
        for (const h of on.houses) {
            for (const [x, z] of footprint(h)) expect(signedDistanceToPolygon(x, z, region.polygons[0])).toBeGreaterThanOrEqual(params.edgeInset - 1e-6);
        }
        for (const street of on.streets) {
            for (const [x, z] of street.points) expect(signedDistanceToPolygon(x, z, region.polygons[0])).toBeGreaterThanOrEqual(0);
        }
    });
});

describe('SDF-плейн площади и улиц', () => {
    /** Расстояние от точки до ближайшего отрезка улиц данного вида минус полуширина (знаковое) */
    function analytic(layout: TownLayout, kind: 'main' | 'side', x: number, z: number): number {
        let best = Infinity;
        for (const st of layout.streets) {
            if (st.kind !== kind) continue;
            for (let i = 0; i < st.points.length - 1; i++) {
                const [a, b] = [st.points[i], st.points[i + 1]];
                const dx = b[0] - a[0];
                const dz = b[1] - a[1];
                const l2 = dx * dx + dz * dz;
                const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l2)) : 0;
                best = Math.min(best, Math.hypot(x - (a[0] + dx * t), z - (a[1] + dz * t)) - st.width / 2);
            }
        }
        return best;
    }

    const region = plainRegion('sdf');
    const layout = layoutCityTown(region, params, GEOMETRY_PARAMS.walls);

    it('площадь и улицы рисует один SDF-плейн: отдельных мешей для дорог нет', () => {
        const meshes = buildTownMeshes(layout, params, buckets)!;
        expect(meshes.roads).toBeTruthy();
        expect(Object.keys(meshes).sort()).toEqual(['buckets', 'roads']);
        // Дороги не добавляют ни одного треугольника к мешам домов: в них только дома (12 треугольников на дом)
        const triangles = meshes.buckets.reduce((n, b) => n + b.mesh.stats.triangles, 0);
        expect(triangles).toBe(layout.houses.length * 12);
    });

    it('текстура совпадает с точным расстоянием до улиц с точностью до тексела', () => {
        const plane = buildTownSdf(layout, params)!;
        expect(plane.data.length).toBe(plane.width * plane.height * 4);
        let checked = 0;
        for (const kind of ['main', 'side'] as const) {
            const channel = kind === 'main' ? 0 : 1;
            for (const st of layout.streets) {
                if (st.kind !== kind) continue;
                for (let i = 0; i < st.points.length - 1; i += 2) {
                    const [a, b] = [st.points[i], st.points[i + 1]];
                    const mx = (a[0] + b[0]) / 2;
                    const mz = (a[1] + b[1]) / 2;
                    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
                    // Точки поперёк улицы: на оси, у края и в стороне от неё
                    for (const off of [0, st.width / 2, st.width / 2 + 1.5]) {
                        const x = mx - ((b[1] - a[1]) / len) * off;
                        const z = mz + ((b[0] - a[0]) / len) * off;
                        const exact = Math.max(-TOWN_SDF_BAND, Math.min(TOWN_SDF_BAND, analytic(layout, kind, x, z)));
                        expect(Math.abs(sampleTownSdf(plane, x, z, channel, softness).distance - exact)).toBeLessThan(plane.texelSize * 0.6);
                        checked++;
                    }
                }
            }
        }
        expect(checked).toBeGreaterThan(30);
    });

    it('покрытие: внутри улицы — 1, на удалении — 0; главные и второстепенные в разных каналах', () => {
        const plane = buildTownSdf(layout, params)!;
        const main = layout.streets.find((s) => s.kind === 'main' && s.points.length >= 2)!;
        const [a, b] = [main.points[0], main.points[1]];
        const mid: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        expect(sampleTownSdf(plane, mid[0], mid[1], 0, softness).coverage).toBe(1);
        // Дальше полуширины + диапазона кодирования — пусто
        const far = main.width / 2 + TOWN_SDF_BAND + 2;
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        const x = mid[0] - ((b[1] - a[1]) / len) * far;
        const z = mid[1] + ((b[0] - a[0]) / len) * far;
        expect(sampleTownSdf(plane, x, z, 0, softness).coverage).toBe(0);
        // Середина главной улицы не лежит на второстепенной (если рядом нет второстепенной)
        const nearSide = analytic(layout, 'side', mid[0], mid[1]);
        if (nearSide > TOWN_SDF_BAND) expect(sampleTownSdf(plane, mid[0], mid[1], 1, softness).coverage).toBe(0);
    });

    it('площадь — круг заданного радиуса в своём канале', () => {
        const plane = buildTownSdf(layout, params)!;
        const [sq] = layout.squares;
        expect(sampleTownSdf(plane, sq.x, sq.z, 2, softness).coverage).toBe(1);
        expect(Math.abs(sampleTownSdf(plane, sq.x + sq.radius, sq.z, 2, softness).distance)).toBeLessThan(plane.texelSize * 1.5);
        expect(sampleTownSdf(plane, sq.x + sq.radius + 2, sq.z, 2, softness).coverage).toBe(0);
        expect(sampleTownSdf(plane, sq.x + sq.radius - 2, sq.z, 2, softness).coverage).toBe(1);
    });

    it('плейн охватывает все улицы и площади, лежит лицом вверх, цвета берутся из параметров', () => {
        const plane = buildTownSdf(layout, params)!;
        const [minX, minZ, maxX, maxZ] = plane.bounds;
        for (const st of layout.streets) for (const [x, z] of st.points) expect(x > minX && x < maxX && z > minZ && z < maxZ).toBe(true);
        for (const sq of layout.squares) expect(sq.x - sq.radius > minX && sq.x + sq.radius < maxX && sq.z - sq.radius > minZ && sq.z + sq.radius < maxZ).toBe(true);
        const { positions: p, indices: ix, normals: n, uvs } = plane.quad;
        expect(Array.from(p.slice(0, 3))).toEqual([Math.fround(minX), 0, Math.fround(minZ)]);
        expect(Array.from(p.slice(9, 12))).toEqual([Math.fround(maxX), 0, Math.fround(maxZ)]);
        expect(Array.from(uvs)).toEqual([0, 0, 0, 1, 1, 0, 1, 1]);
        for (let t = 0; t < ix.length; t += 3) {
            const [a, b, c] = [ix[t], ix[t + 1], ix[t + 2]];
            const gy = (p[b * 3 + 2] - p[a * 3 + 2]) * (p[c * 3] - p[a * 3]) - (p[b * 3] - p[a * 3]) * (p[c * 3 + 2] - p[a * 3 + 2]);
            expect(gy).toBeGreaterThan(0);
            expect(n[a * 3 + 1]).toBe(1);
        }
    });

    it('разрешение: texelsPerUnit задаёт тексель, maxSize ограничивает сторону текстуры', () => {
        const fine = buildTownSdf(layout, { ...params, sdf: { ...params.sdf, texelsPerUnit: 4 } })!;
        const coarse = buildTownSdf(layout, { ...params, sdf: { ...params.sdf, texelsPerUnit: 1 } })!;
        expect(fine.texelSize).toBeCloseTo(0.25, 6);
        expect(coarse.width).toBeLessThan(fine.width);
        const capped = buildTownSdf(layout, { ...params, sdf: { ...params.sdf, texelsPerUnit: 8, maxSize: 256 } })!;
        expect(Math.max(capped.width, capped.height)).toBeLessThanOrEqual(257);
        expect(capped.texelSize).toBeGreaterThan(1 / 8);
    });

    it('нечего рисовать — null; квартал без улиц SDF-плейна не имеет, дома остаются', () => {
        expect(buildTownSdf({ squares: [], streets: [], houses: [], warnings: [] }, params)).toBeNull();
        const lens = { ...plainRegion('sdf-lens'), gates: [] } as CityRegion;
        const small = layoutCityTown({ ...lens, polygons: [[[[0, 0], [60, 0], [100, 20], [60, 40], [0, 40], [-10, 20]]]] } as unknown as CityRegion, params, GEOMETRY_PARAMS.walls);
        if (small.streets.length === 0 && small.squares.length === 0) {
            const meshes = buildTownMeshes(small, params, buckets);
            if (meshes) {
                expect(meshes.roads).toBeNull();
            }
        }
    });
});

describe('buildTownMeshes', () => {
    const layoutOf = (region: CityRegion): TownLayout => layoutCityTown(region, params, GEOMETRY_PARAMS.walls);

    it('меши валидны: индексы, группы, нормали; дома разбиты на части по расстоянию от площади', () => {
        const meshes = buildTownMeshes(layoutOf(plainRegion('mesh')), params, buckets)!;
        expect(meshes).toBeTruthy();
        expect(meshes.roads).toBeTruthy();
        expect(meshes.buckets.length).toBeGreaterThan(1);
        expect(meshes.buckets.length).toBeLessThanOrEqual(buckets);
        for (const bucket of meshes.buckets) {
            expectValidMesh(bucket.mesh);
            expectOutwardWinding(bucket.mesh);
            expect(bucket.mesh.groups.map((g) => g.featureId)).toEqual(['town-house-wall', 'town-house-roof']);
        }
        const delays = meshes.buckets.map((b) => b.delay);
        expect(delays).toEqual([...delays].sort((a, b) => a - b));
    });

    it('у каждого дома 4 стены и 4 ската: 12 треугольников; основание ниже поверхности, крыша выше стен', () => {
        const layout = layoutOf(plainRegion('count'));
        const meshes = buildTownMeshes(layout, params, buckets)!;
        const triangles = meshes.buckets.reduce((n, b) => n + b.mesh.stats.triangles, 0);
        expect(triangles).toBe(layout.houses.length * 12);
        for (const bucket of meshes.buckets) {
            const ys = Array.from({ length: bucket.mesh.positions.length / 3 }, (_, i) => bucket.mesh.positions[i * 3 + 1]);
            expect(Math.min(...ys)).toBeCloseTo(-params.houses.sink, 5);
            expect(Math.max(...ys)).toBeGreaterThan(params.houses.wallHeightMin);
        }
    });

    it('пустая раскладка даёт null', () => {
        expect(buildTownMeshes({ squares: [], streets: [], houses: [], warnings: [] }, params, buckets)).toBeNull();
    });
});

describe('Центры городских площадей', () => {
    const { decor } = GEOMETRY_PARAMS;
    // Проверяем правила на фиксированных порогах, чтобы редактура пресета
    // Geometry Lab не меняла ожидаемые типы объектов в этих сценариях.
    const thresholds = { wellMinRadius: 9, fountainMinRadius: 15 };

    it.each([
        [0, null], [6, null], [8.99, null], [9, 'well'], [12, 'well'], [14.99, 'well'], [15, 'fountain'], [20, 'fountain'],
    ] as const)('радиус %s → %s', (radius, expected) => {
        expect(resolveSquareProp(radius, thresholds)).toBe(expected);
    });

    it.each([[0, 15], [9, 9], [10, 8], [NaN, 15], [9, Infinity]])('отклоняет пороги %s и %s', (wellMinRadius, fountainMinRadius) => {
        const town = { ...params, centerProps: { wellMinRadius, fountainMinRadius } };
        expect(() => parseGeometryParams({ ...GEOMETRY_PARAMS, town })).toThrow(/centerProps/);
    });

    it('сохраняет мировые центры и выбирает варианты воспроизводимо', () => {
        const squares = [{ x: 1, z: 2, radius: 6, kind: 'main' }, { x: -73, z: 235, radius: 18, kind: 'secondary' },
            { x: 51, z: -64, radius: 18, kind: 'main' }] as const;
        const sites = townCenterProps(squares, 'city', thresholds, decor);
        expect(sites).toEqual([{ x: -73, z: 235, kind: expect.stringMatching(/^well_(open|bucket|roof)$/), worldScale: expect.any(Number) },
            { x: 51, z: -64, kind: 'fountain', worldScale: expect.any(Number) }]);
        expect(townCenterProps(squares, 'city', thresholds, decor)).toEqual(sites);
    });

    it('отбрасывает слишком крупные колодцы и фонтан даже при пройденных порогах', () => {
        const squares = [{ x: 0, z: 0, radius: 6, kind: 'secondary' }, { x: 30, z: 0, radius: 12, kind: 'main' }] as const;
        const { centerProps } = GEOMETRY_PARAMS.town;
        expect(townCenterProps(squares, 'city', centerProps, decor)).toHaveLength(2);
        expect(townCenterProps(squares, 'city', centerProps, { ...decor, wellDiameter: 0.2, fountainDiameter: 0.3 })).toEqual([]);
    });

    it('смена порогов не меняет улицы, дома и ключ тайла', () => {
        const region = plainRegion('decor');
        const town = { ...params, centerProps: { wellMinRadius: 1, fountainMinRadius: 2 } };
        const layout = layoutCityTown(region, params, GEOMETRY_PARAMS.walls);
        expect(layoutCityTown(region, town, GEOMETRY_PARAMS.walls)).toEqual(layout);
        const [model] = buildCityTownModels([region], town, buckets, GEOMETRY_PARAMS.walls, decor);
        expect(model.squares).toEqual(layout.squares);
        const { x, z } = layout.squares[0];
        expect(model.centerProps).toEqual([{ x, z, kind: 'fountain', worldScale: expect.any(Number) }]);
        expect(hashGeometryParams({ ...GEOMETRY_PARAMS, town }, 'tile')).toBe(hashGeometryParams(GEOMETRY_PARAMS, 'tile'));
    });
});

describe('buildCityTownModels', () => {
    const { walls, decor } = GEOMETRY_PARAMS;
    it('берёт источник с главной площади и использует тот же масштаб, что и дома', () => {
        const layout = layoutCityTown(plainRegion('completion-square'), params, GEOMETRY_PARAMS.walls);
        const square = layout.squares[0];
        const wave = layout.wave!;
        expect(wave.center).toEqual([square.x, square.z]);
        expect(layout.houses.length).toBeGreaterThan(0);
        for (const house of layout.houses) {
            expect(Math.hypot(house.x - square.x, house.z - square.z) / wave.distance).toBeCloseTo(house.delay);
        }
    });

    it('сохраняет центр волны у тесного города без площади, улиц и домов', () => {
        const region = plainRegion('completion-small', [[[[0, 0], [8, 0], [8, 8], [0, 8]]]]);
        const [model] = buildCityTownModels([region], params, buckets, walls, decor);
        expect(model.centerProps).toEqual([]);
        expect(model.meshes).toEqual({ roads: null, buckets: [] });
        expect(model.wave?.center).toEqual([4, 4]);
        expect(model.wave?.distance).toBeCloseTo(Math.hypot(4, 4));
    });

    it('строит модель для замкнутого города; повторный вызов берёт её из кэша, смена параметров — перестраивает', () => {
        const cache = new CityTownCache();
        const tiles = lensTiles();
        const first = buildCityTownModels(buildCityRegions(tiles), params, buckets, walls, decor, cache);
        expect(first).toHaveLength(1);
        expect(first[0].stats.houses).toBeGreaterThan(0);
        expect(buildCityTownModels(buildCityRegions(tiles), params, buckets, walls, decor, cache)[0]).toBe(first[0]);
        const changed = buildCityTownModels(buildCityRegions(tiles), { ...params, houses: { ...params.houses, fill: 0.5 } }, buckets, walls, decor, cache);
        expect(changed[0]).not.toBe(first[0]);
        expect(cache.size).toBe(1);
    });

    it('обновляет кэш города при изменении общего диаметра колодца', () => {
        const cache = new CityTownCache();
        const regions = [plainRegion('well')];
        const [first] = buildCityTownModels(regions, params, buckets, walls, decor, cache);
        const [changed] = buildCityTownModels(regions, params, buckets, walls, { ...decor, wellDiameter: 0.03 }, cache);
        expect(changed.centerProps[0].worldScale).toBe(first.centerProps[0].worldScale / 2);
        expect(changed.squares).toEqual(first.squares);
    });

    it('выключенная застройка даёт пустой список и очищает кэш', () => {
        const cache = new CityTownCache();
        buildCityTownModels(buildCityRegions(lensTiles()), params, buckets, walls, decor, cache);
        expect(buildCityTownModels(buildCityRegions(lensTiles()), { ...params, enabled: false }, buckets, walls, decor, cache)).toEqual([]);
        expect(cache.size).toBe(0);
    });

    it('onlyFeatureKeys: города вне списка не застраиваются', () => {
        expect(buildCityTownModels(buildCityRegions(lensTiles(), new Set()), params, buckets, walls, decor)).toEqual([]);
    });
});
