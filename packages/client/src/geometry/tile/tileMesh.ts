// packages/client/src/geometry/tile/tileMesh.ts
// ============================================
// 🧱 МЕШ ТАЙЛА: ДОРОЖНЫЕ ЛЕНТЫ И ПОЛИГОНАЛЬНЫЕ ПОВЕРХНОСТИ
// ============================================
// Превращает результат процессора (полигоны фич) в готовые буферы
// для three: буферы поверхностей, позиции моделей и выборка высоты для установки пропсов.
//
// Модуль чистый: без three и React, поэтому его можно тестировать
// в node и кэшировать как данные.
//
// 🌟 ЧТО ДАЁТ ВМЕСТО ExtrudeGeometry
//   • ОДИН меш на тайл вместо 6–7 отдельных (меньше draw call-ов)
//   • Группы по featureId — по индексу треугольника можно узнать,
//     в какую фичу кликнули / навели (подсветка регионов)
//   • Стены только там, где они видны: рёбра на границе тайла
//     не строятся (стык с соседом), поля стен не требуют вовсе
//   • Сглаженные нормали стен с углом складки (органичные контуры
//     без «фасеточности», но с чёткими углами)
//   • Один контракт для одиночного тайла и для доски с инстансингом
//
// 🧭 СИСТЕМА КООРДИНАТ
//   Точка контура (x, y) → мировая (x, высота, y).
//   Юг (y > 0) = +z = низ экрана при виде сверху — совпадает с 2D/SVG.
//   (Старый Tile3DView через rotateX(-π/2) отправлял y в -z, и 3D-вид
//   был зеркален по оси север-юг относительно 2D.)
//   Поворот тайла на θ° по часовой стрелке в 2D = rotation.y = -θ в three.
//
// ⛰️ РЕЛЬЕФ ПОЛЕЙ (mesh.terrain, шум Перлина в мировых координатах, см. terrain.ts)
//   Рельеф живёт не в мешах тайлов, а в ОБЩИХ мешах регионов (fieldRegions.ts): поля соседних
//   тайлов сшиваются в один полигон, и верх региона строится одной равномерной сеткой
//   (fieldTriangulation.ts: контур, разбитый на равные отрезки + треугольная решётка внутри,
//   триангуляция Делоне). Высота вершины — мировой шум; у рёбер дорог и городов рельеф затухает.
//   Стены поля идут по тем же вершинам контура, что и верх — щелей нет. Если равномерная
//   сетка не построилась, берётся запасной путь: earcut + измельчение длинных рёбер.
//   Дороги, площади и города остаются плоскими и остаются в мешах тайлов.
//
//   Бандл тайла при включённом рельефе строится БЕЗ полей (fieldsOmitted) и несёт их полигоны
//   (fieldPolygons) для сборки регионов. В бандле также хранятся слоты дорожной
//   кладки и статический меш бордюров перекрёстков.
//
// 📦 ЗАВИСИМОСТЬ: пакет `earcut` (+ `@types/earcut`)
// ============================================
import earcut from 'earcut';
import type { JunctionKind } from './roads/junctionPlacement';
import type { Point, Polygon, Ring } from '@fiefdom/shared/geometry/types';
import type { FeatureType, TileFeature } from '@fiefdom/shared/game/types';
import { flattenTerrainHeight, terrainGroundY, tileTerrainFlatten, type TerrainFlatten } from '../terrain/terrainFlatten';
import { HALF } from './generators/sides';
import type { FeatureSpot } from './spots';
import {
    DEFAULT_TERRAIN_PARAMS,
    terrainFieldFor,
    featureFactor,
    resolveTerrainParams,
    type TerrainField,
    type TerrainParams,
} from '../terrain/terrain';
import { triangulateFieldUniform } from '../terrain/fieldTriangulation';
import { SegmentGrid, edgeChain, refineTriangles } from '../terrain/terrainSurface';
import { roadSectionRange } from './geometryProcessor';
import type { TessellatedLine } from './tessellate';
import type { TileGeometryResult } from './types';
import { buildCurbMesh, buildTileRoadCurbs, type RoadCurbSegment } from './roads/roadCurbs';
import type { RoadCurbParams } from './roads/curbParams';

// ============================================
// ⚙️ ПАРАМЕТРЫ МЕША
// ============================================

export type MeshSurface = 'base' | 'field' | 'road' | 'plaza' | 'city' | 'monastery';

export interface MeshParams {
    /** Высота подложки под всем тайлом (юниты) */
    baseHeight: number;
    /** Толщина слоя каждой поверхности НАД подложкой (юниты) */
    heights: Record<Exclude<MeshSurface, 'base' | 'monastery'>, number>;
    /** Угол складки стен (градусы): мягче — сглаженные нормали, острее — отдельные */
    wallCreaseAngle: number;
    /** Строить ли стены на рёбрах, лежащих на границе тайла (и подложку) */
    boundaryWalls: boolean;
    /** Рельеф полей (карта высот или шум) */
    terrain: TerrainParams;
}

/** Значения повторяют прежний Tile3DView: подложка 4, поля 4, дороги/площади/города 2, монастырь 4 */
export const DEFAULT_MESH_PARAMS: Readonly<MeshParams> = {
    baseHeight: 4,
    heights: { field: 4, road: 2, plaza: 2, city: 2 },
    wallCreaseAngle: 35,
    boundaryWalls: false,
    terrain: DEFAULT_TERRAIN_PARAMS,
};

const finite = (v: unknown, fallback: number): number =>
    typeof v === 'number' && Number.isFinite(v) ? v : fallback;

export interface MeshParamsInput {
    baseHeight?: number;
    heights?: Partial<MeshParams['heights']>;
    wallCreaseAngle?: number;
    boundaryWalls?: boolean;
    terrain?: Partial<TerrainParams>;
}

export function resolveMeshParams(partial?: MeshParamsInput): MeshParams {
    const d = DEFAULT_MESH_PARAMS;
    const heights = { ...d.heights };
    for (const key of Object.keys(heights) as (keyof MeshParams['heights'])[]) {
        heights[key] = Math.max(0.1, finite(partial?.heights?.[key], d.heights[key]));
    }
    return {
        baseHeight: Math.max(0, finite(partial?.baseHeight, d.baseHeight)),
        heights,
        wallCreaseAngle: Math.min(180, Math.max(0, finite(partial?.wallCreaseAngle, d.wallCreaseAngle))),
        boundaryWalls: partial?.boundaryWalls ?? d.boundaryWalls,
        terrain: resolveTerrainParams(partial?.terrain),
    };
}

// ============================================
// 📦 РЕЗУЛЬТАТ
// ============================================

export interface MeshGroup {
    readonly featureId: string;
    readonly surface: MeshSurface;
    /** Смещение в массиве индексов */
    readonly start: number;
    /** Число индексов (кратно 3) */
    readonly count: number;
}

/** Material assignment for a contiguous set of vertices in a merged structure. */
export interface MeshPaintPart {
    readonly surface: 'stone' | 'houseWall' | 'roof';
    readonly seed: string;
    readonly firstVertex: number;
    readonly vertexCount: number;
}

export interface TileMeshStats {
    readonly vertices: number;
    readonly triangles: number;
    readonly topTriangles: number;
    readonly wallQuads: number;
    /** Макс. относительное расхождение площади триангуляции и площади полигона */
    readonly maxTopDeviation: number;
    /** Какой полигон дал это расхождение: `поверхность:фича` (для отчётов тестов) */
    readonly worstTopPolygon?: string;
    /** Стены, пропущенные на границе тайла */
    readonly skippedBoundaryEdges: number;
    /** Треугольников верха полей после измельчения под рельеф (0 — рельеф выключен) */
    readonly terrainTriangles?: number;
    /** Полей, для которых равномерная сетка не построилась и взят запасной путь (earcut + измельчение) */
    readonly terrainFallbacks?: number;
}

interface TileModelSiteBase {
    readonly id: string;
    readonly x: number;
    readonly y: number;
    readonly z: number;
    /** Масштаб исходника монастыря либо целевая ширина декорации в координатах доски. */
    readonly size: number;
    readonly rotation: number;
}

export type TileModelSite = TileModelSiteBase & (
    { readonly kind: 'monastery'; readonly group: MeshGroup } | { readonly kind: JunctionKind }
);

export interface TileMeshData {
    readonly plazaCurbs?: TileMeshData;
    readonly modelSites?: readonly TileModelSite[];
    readonly positions: Float32Array;
    readonly normals: Float32Array;
    readonly indices: Uint32Array;
    readonly groups: readonly MeshGroup[];
    readonly paintParts?: readonly MeshPaintPart[];
    readonly stats: TileMeshStats;
}

/** Минимальное описание фичи, нужное мешу */
export type MeshFeature = Pick<TileFeature, 'id' | 'type'>;

// ============================================
// 📐 ХЕЛПЕРЫ КОЛЕЦ
// ============================================

/** Убирает подряд идущие дубликаты и замыкающую точку, совпадающую с первой */
function cleanRing(ring: Ring): Point[] {
    const out: Point[] = [];
    for (const p of ring) {
        const prev = out[out.length - 1];
        if (!prev || Math.abs(prev[0] - p[0]) > 1e-9 || Math.abs(prev[1] - p[1]) > 1e-9) out.push(p);
    }
    while (out.length > 1) {
        const first = out[0];
        const last = out[out.length - 1];
        if (Math.abs(first[0] - last[0]) < 1e-9 && Math.abs(first[1] - last[1]) < 1e-9) out.pop();
        else break;
    }
    return out;
}

/** Знаковая площадь (в плоскости x, y контура) */
function signedArea(ring: readonly Point[]): number {
    let a = 0;
    for (let i = 0; i < ring.length; i++) {
        const [x1, y1] = ring[i];
        const [x2, y2] = ring[(i + 1) % ring.length];
        a += x1 * y2 - x2 * y1;
    }
    return a / 2;
}

/** Координата лежит на линии сетки доски (граница клеток: HALF + k·TILE) */
function onGridLine(v: number): boolean {
    const t = (v - HALF) / (2 * HALF);
    return Math.abs(t - Math.round(t)) * 2 * HALF < 1e-6;
}

/**
 * Ребро целиком лежит на границе клеток доски. Для локальных координат тайла это стороны ±HALF,
 * для мировых координат региона — любая линия сетки (там, где соседа нет, ребро остаётся границей).
 */
function isBoundaryEdge(a: Point, b: Point): boolean {
    const eps = 1e-6;
    const onX = Math.abs(a[0] - b[0]) < eps && onGridLine(a[0]);
    const onY = Math.abs(a[1] - b[1]) < eps && onGridLine(a[1]);
    return onX || onY;
}

// ============================================
// 🏗️ ПОСТРОИТЕЛЬ БУФЕРОВ
// ============================================

/** Как стены поля берут высоты и разрезы из измельчённой крышки */
interface WallProfile {
    /** Для каждого ребра кольца — вершины крышки вдоль него (от начала до конца ребра) */
    readonly chains: readonly (readonly number[])[];
    readonly xz: readonly number[];
    /** Высота верха в каждой вершине крышки */
    readonly ys: ArrayLike<number>;
}

interface TerrainContext {
    readonly params: TerrainParams;
    /** Шум поля в мировых координатах. За исходную высоту подъездной дороги берём её обычную плоскую отметку. */
    readonly field?: TerrainField;
    /** Применяем профиль высот основания к исходной высоте перед расчётом нормалей. */
    readonly adjustHeight?: (x: number, z: number, height: number) => number;
}

type Edge = readonly [Point, Point];
const samePoint = (a: Point, b: Point) => a[0] === b[0] && a[1] === b[1];
const sameEdge = (a: Point, b: Point, [c, d]: Edge) =>
    (samePoint(a, c) && samePoint(b, d)) || (samePoint(a, d) && samePoint(b, c));

class MeshBuilder {
    readonly pos: number[] = [];
    readonly nor: number[] = [];
    readonly idx: number[] = [];
    readonly groups: MeshGroup[] = [];

    topTriangles = 0;
    wallQuads = 0;
    maxDeviation = 0;
    worstPolygon = '';
    /** Полигон, который сейчас строится (для диагностики расхождения площади) */
    private currentLabel = '';
    skippedBoundary = 0;
    terrainTriangles = 0;
    terrainFallbacks = 0;

    constructor(private readonly params: MeshParams) {}

    private vertex(x: number, y: number, z: number, n: readonly [number, number, number]): number {
        const index = this.pos.length / 3;
        this.pos.push(x, y, z);
        this.nor.push(n[0], n[1], n[2]);
        return index;
    }

    private trackDeviation(deviation: number): void {
        if (deviation > this.maxDeviation) {
            this.maxDeviation = deviation;
            this.worstPolygon = this.currentLabel;
        }
    }

    /** Один полигон: крышка + стены. Записывается как одна группа. */
    addPolygon(
        featureId: string, surface: MeshSurface, polygon: Polygon, top: number, bottom: number,
        sharedEdges?: readonly Edge[],
    ): void {
        const rings = polygon.map(cleanRing).filter((r) => r.length >= 3);
        if (rings.length === 0 || signedArea(rings[0]) === 0) return;
        this.currentLabel = `${surface}:${featureId}`;

        const start = this.idx.length;

        if (top > bottom) this.addCap(rings, top);
        rings.forEach((ring, ringIndex) => this.addWalls(ring, ringIndex > 0, top, bottom, undefined, sharedEdges));

        const count = this.idx.length - start;
        if (count > 0) this.groups.push({ featureId, surface, start, count });
    }

    /** Два треугольника на пару сечений. Индексы идут по часовой в плоскости XZ, нормаль смотрит вверх. */
    addRoadRibbon(
        featureId: string, line: TessellatedLine, from: number, to: number, ring: Ring,
        top: number, bottom: number, sharedEdges: readonly Edge[],
    ): void {
        if (top <= bottom) return;
        const start = this.idx.length;
        const base = this.pos.length / 3;
        for (let i = from; i <= to; i++) {
            const [lx, lz] = line.left[i];
            const [rx, rz] = line.right[i];
            this.vertex(lx, top, lz, [0, 1, 0]);
            this.vertex(rx, top, rz, [0, 1, 0]);
        }
        for (let i = base; i < base + 2 * (to - from); i += 2) {
            this.idx.push(i, i + 2, i + 1, i + 1, i + 2, i + 3);
            this.topTriangles += 2;
        }
        this.addWalls(ring, false, top, bottom, undefined, sharedEdges);
        this.groups.push({ featureId, surface: 'road', start, count: this.idx.length - start });
    }

    /** Только стены (подложка: крышку скрывают поверхности над ней) */
    addWallsOnly(featureId: string, surface: MeshSurface, ring: Ring, top: number, bottom: number): void {
        const cleaned = cleanRing(ring);
        if (cleaned.length < 3) return;
        const start = this.idx.length;
        this.addWalls(cleaned, false, top, bottom);
        const count = this.idx.length - start;
        if (count > 0) this.groups.push({ featureId, surface, start, count });
    }

    // --- Триангуляция полигона с дырками ---
    /** earcut + единая ориентация треугольников (нормаль вверх) + контроль площади */
    private triangulate(rings: Point[][]): {
        flat: number[];
        offsets: number[];
        triangles: number[];
    } {
        const flat: number[] = [];
        const holes: number[] = [];
        const offsets: number[] = [];
        rings.forEach((ring, i) => {
            if (i > 0) holes.push(flat.length / 2);
            offsets.push(flat.length / 2);
            for (const [x, z] of ring) flat.push(x, z);
        });

        const raw = earcut(flat, holes, 2);
        const triangles: number[] = [];
        let trianglesArea = 0;
        for (let t = 0; t < raw.length; t += 3) {
            const a = raw[t];
            let b = raw[t + 1];
            let c = raw[t + 2];

            const ax = flat[a * 2], az = flat[a * 2 + 1];
            const bx = flat[b * 2], bz = flat[b * 2 + 1];
            const cx = flat[c * 2], cz = flat[c * 2 + 1];
            const cross = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);

            // Нормаль (B−A)×(C−A) смотрит вверх, когда cross < 0 (в плоскости x, z)
            if (cross > 0) [b, c] = [c, b];
            trianglesArea += Math.abs(cross) / 2;
            triangles.push(a, b, c);
        }

        // Контроль триангуляции: сумма площадей против площади полигона
        const polygonArea = rings.reduce(
            (sum, ring, i) => sum + (i === 0 ? 1 : -1) * Math.abs(signedArea(ring)),
            0
        );
        if (polygonArea > 1e-9) {
            this.trackDeviation(Math.abs(trianglesArea - polygonArea) / polygonArea);
        }

        return { flat, offsets, triangles };
    }

    // --- Верхняя крышка (плоская) ---
    private addCap(rings: Point[][], y: number): void {
        const { flat, triangles } = this.triangulate(rings);
        const base = this.pos.length / 3;
        for (let i = 0; i < flat.length; i += 2) {
            this.vertex(flat[i], y, flat[i + 1], [0, 1, 0]);
        }
        for (let t = 0; t < triangles.length; t += 3) {
            this.idx.push(base + triangles[t], base + triangles[t + 1], base + triangles[t + 2]);
            this.topTriangles++;
        }
    }

    // --- Верх поля с рельефом ---
    /**
     * Поле с рельефом: крышка измельчается, вершины получают высоту,
     * стены идут по разрезанным рёбрам. Одна группа на полигон, как и у плоских поверхностей.
     */
    addTerrainPolygon(
        featureId: string, polygon: Polygon, top: number, bottom: number, terrain: TerrainContext
    ): void {
        const rings = polygon.map(cleanRing).filter((r) => r.length >= 3);
        if (rings.length === 0 || signedArea(rings[0]) === 0 || !(top > bottom)) return;
        this.currentLabel = `field:${featureId}`;

        const tp = terrain.params;
        const start = this.idx.length;

        // 1) Равномерная сетка верха; нет — запасной путь (earcut + измельчение длинных рёбер)
        let surface: { xz: number[]; triangles: number[]; chains: number[][][] };
        // Лимит вершин задан на площадь одного тайла: большой регион получает пропорционально больше
        const area = rings.reduce((sum, ring, i) => sum + (i === 0 ? 1 : -1) * Math.abs(signedArea(ring)), 0);
        const budget = Math.round(tp.maxVertices * Math.max(1, area / (4 * HALF * HALF)));
        const grid = triangulateFieldUniform(rings, tp.gridStep, budget);
        if (grid) {
            surface = grid;
            this.trackDeviation(grid.areaDeviation);
        } else {
            this.terrainFallbacks++;
            const tri = this.triangulate(rings);
            const refined = refineTriangles(tri.flat, tri.triangles, tp.gridStep, budget);
            surface = {
                xz: refined.xz,
                triangles: refined.triangles,
                chains: rings.map((ring, r) =>
                    ring.map((_, i) =>
                        edgeChain(tri.offsets[r] + i, tri.offsets[r] + ((i + 1) % ring.length), refined.splits)
                    )
                ),
            };
        }
        const vertexCount = surface.xz.length / 2;

        // 2) Рёбра, у которых рельеф должен затухать: всё, что не лежит на границе клеток доски
        //    (то есть края дорог, площадей и городов)
        const segments: number[] = [];
        if (terrain.field && tp.featureFade > 0) {
            for (const ring of rings) {
                for (let i = 0; i < ring.length; i++) {
                    const a = ring[i];
                    const b = ring[(i + 1) % ring.length];
                    if (!isBoundaryEdge(a, b)) segments.push(a[0], a[1], b[0], b[1]);
                }
            }
        }

        // 3) Высота каждой вершины (координаты полигона — мировые)
        const fadeIndex = segments.length > 0 ? new SegmentGrid(segments, tp.featureFade) : null;
        const ys = new Float64Array(vertexCount);
        for (let v = 0; v < vertexCount; v++) {
            const x = surface.xz[v * 2];
            const z = surface.xz[v * 2 + 1];
            const factor = fadeIndex ? featureFactor(fadeIndex.distance(x, z, tp.featureFade), tp.featureFade) : 1;
            const height = top + tp.amplitude * (terrain.field?.elevation(x, z) ?? 0) * factor;
            ys[v] = terrain.adjustHeight?.(x, z, height) ?? height;
        }

        // 4) Нормали: сумма нормалей смежных граней, взвешенных площадью
        const nx = new Float64Array(vertexCount);
        const ny = new Float64Array(vertexCount);
        const nz = new Float64Array(vertexCount);
        const T = surface.triangles;
        for (let t = 0; t < T.length; t += 3) {
            const ia = T[t], ib = T[t + 1], ic = T[t + 2];
            const ux = surface.xz[ib * 2] - surface.xz[ia * 2];
            const uy = ys[ib] - ys[ia];
            const uz = surface.xz[ib * 2 + 1] - surface.xz[ia * 2 + 1];
            const wx = surface.xz[ic * 2] - surface.xz[ia * 2];
            const wy = ys[ic] - ys[ia];
            const wz = surface.xz[ic * 2 + 1] - surface.xz[ia * 2 + 1];
            const cx = uy * wz - uz * wy;
            const cy = uz * wx - ux * wz;
            const cz = ux * wy - uy * wx;
            for (const i of [ia, ib, ic]) {
                nx[i] += cx;
                ny[i] += cy;
                nz[i] += cz;
            }
        }

        // 5) Вершины верха: позиция и нормаль
        const base = this.pos.length / 3;
        for (let v = 0; v < vertexCount; v++) {
            const len = Math.hypot(nx[v], ny[v], nz[v]);
            const n: [number, number, number] = len > 1e-12 ? [nx[v] / len, ny[v] / len, nz[v] / len] : [0, 1, 0];
            this.vertex(surface.xz[v * 2], ys[v], surface.xz[v * 2 + 1], n);
        }
        for (let t = 0; t < T.length; t += 3) {
            this.idx.push(base + T[t], base + T[t + 1], base + T[t + 2]);
        }
        this.topTriangles += T.length / 3;
        this.terrainTriangles += T.length / 3;

        // 6) Стены по тем же разрезанным рёбрам и с теми же высотами
        rings.forEach((ring, ringIndex) =>
            this.addWalls(ring, ringIndex > 0, top, bottom, {
                chains: surface.chains[ringIndex],
                xz: surface.xz,
                ys,
            })
        );

        const count = this.idx.length - start;
        if (count > 0) this.groups.push({ featureId, surface: 'field', start, count });
    }

    // --- Стены ---
    private addWalls(
        ring: Ring,
        isHole: boolean,
        top: number,
        bottom: number,
        profile?: WallProfile,
        sharedEdges: readonly Edge[] = [],
    ): void {
        const n = ring.length;
        if (top <= bottom) return;

        // Нормаль наружу ИЗ материала: для внешнего кольца — наружу, для дырки — внутрь дырки
        const area = signedArea(ring);
        const sign = (isHole ? -1 : 1) * (area > 0 ? 1 : -1);

        const normals: [number, number][] = new Array(n);
        const skip: boolean[] = new Array(n);
        for (let i = 0; i < n; i++) {
            const a = ring[i];
            const b = ring[(i + 1) % n];
            const dx = b[0] - a[0];
            const dz = b[1] - a[1];
            const len = Math.hypot(dx, dz) || 1;
            normals[i] = [(sign * dz) / len, (-sign * dx) / len];
            skip[i] = !this.params.boundaryWalls && isBoundaryEdge(a, b);
            if (skip[i]) this.skippedBoundary++;
            else skip[i] = sharedEdges.some(edge => sameEdge(a, b, edge));
        }

        const cosCrease = Math.cos((this.params.wallCreaseAngle * Math.PI) / 180);

        /** Нормаль в вершине между рёбрами e1 и e2: сглаженная или нормаль ребра own */
        const cornerNormal = (e1: number, e2: number, own: number): [number, number] => {
            if (skip[e1] || skip[e2]) return normals[own];
            const [ax, az] = normals[e1];
            const [bx, bz] = normals[e2];
            if (ax * bx + az * bz < cosCrease) return normals[own];
            const sx = ax + bx;
            const sz = az + bz;
            const len = Math.hypot(sx, sz);
            return len < 1e-9 ? normals[own] : [sx / len, sz / len];
        };

        for (let i = 0; i < n; i++) {
            if (skip[i]) continue;

            const a = ring[i];
            const b = ring[(i + 1) % n];
            const prev = (i - 1 + n) % n;
            const next = (i + 1) % n;
            const own = normals[i];
            const na = cornerNormal(prev, i, i);
            const nb = cornerNormal(i, next, i);

            // Точки стены вдоль ребра: две (плоский верх) или вся цепочка разрезов (рельеф)
            let pts: { x: number; z: number; top: number }[];
            if (profile) {
                const chain = profile.chains[i];
                pts = chain.map((v) => ({ x: profile.xz[v * 2], z: profile.xz[v * 2 + 1], top: profile.ys[v] }));
            } else {
                pts = [
                    { x: a[0], z: a[1], top },
                    { x: b[0], z: b[1], top },
                ];
            }

            // Геометрическая нормаль треугольника (v0, v1, v2) должна совпасть с нормалью ребра
            const ex = b[0] - a[0];
            const ez = b[1] - a[1];
            // (v1−v0) = (ex, 0, ez); (v2−v0) = (ex, h, ez);  cross.x = −h·ez,  cross.z = h·ex
            const facing = -ez * own[0] + ex * own[1];

            for (let j = 0; j + 1 < pts.length; j++) {
                const p = pts[j];
                const q = pts[j + 1];
                const np = j === 0 ? na : own;
                const nq = j + 2 === pts.length ? nb : own;

                const v0 = this.vertex(p.x, bottom, p.z, [np[0], 0, np[1]]);
                const v1 = this.vertex(q.x, bottom, q.z, [nq[0], 0, nq[1]]);
                const v2 = this.vertex(q.x, q.top, q.z, [nq[0], 0, nq[1]]);
                const v3 = this.vertex(p.x, p.top, p.z, [np[0], 0, np[1]]);

                if (facing >= 0) this.idx.push(v0, v1, v2, v0, v2, v3);
                else this.idx.push(v0, v2, v1, v0, v3, v2);
                this.wallQuads++;
            }
        }
    }

    finish(): TileMeshData {
        const triangles = this.idx.length / 3;
        return {
            positions: new Float32Array(this.pos),
            normals: new Float32Array(this.nor),
            indices: new Uint32Array(this.idx),
            groups: this.groups,
            stats: {
                vertices: this.pos.length / 3,
                triangles,
                topTriangles: this.topTriangles,
                wallQuads: this.wallQuads,
                maxTopDeviation: this.maxDeviation,
                worstTopPolygon: this.worstPolygon,
                skippedBoundaryEdges: this.skippedBoundary,
                terrainTriangles: this.terrainTriangles,
                terrainFallbacks: this.terrainFallbacks,
            },
        };
    }
}

// ============================================
// 🏛️ PUBLIC API
// ============================================

/**
 * Строит меш тайла из результата процессора.
 *
 * Уровни (от подложки): поле — baseHeight + heights.field, дорога/площадь/город —
 * baseHeight + heights.<тип>. Стены каждой поверхности идут от её верха до подложки.
 * У полей стены не нужны: любое их ребро граничит с более высокой поверхностью
 * либо лежит на границе тайла.
 *
 * С включённым рельефом (params.terrain) верх поля поднимается на 0..amplitude над плоским
 * уровнем. Рельеф затухает у дорог и городов, поэтому поле по-прежнему лежит не ниже соседей.
 */
/** Поля, которые нужно описать у FieldRegion: локальный полигон + кому принадлежит */
export interface FieldPolygonRef {
    readonly featureId: string;
    /** Локальные координаты тайла (без поворота) */
    readonly polygon: Polygon;
}

/** Полигоны полей тайла с владельцем: assignFieldFeatures сохраняет ссылку на полигон */
export function collectFieldPolygons(geometry: TileGeometryResult): FieldPolygonRef[] {
    const owner = new Map<Polygon, string>();
    for (const [featureId, multi] of geometry.assignments.fieldGeometries) {
        for (const polygon of multi) owner.set(polygon, featureId);
    }
    return geometry.fields.fieldPolygons.map((polygon, i) => ({
        featureId: owner.get(polygon) ?? `__field_${i}`,
        polygon,
    }));
}

export interface TileMeshOptions {
    /**
     * 'flat' — плоские поля (по умолчанию); 'terrain' — локальный рельеф
     * для цельного превью; 'none' — поверхности поля строятся общими
     * мешами регионов в мировых координатах.
     */
    readonly fields?: 'flat' | 'terrain' | 'none';
}

export function buildTileMesh(
    geometry: TileGeometryResult,
    features: readonly MeshFeature[],
    params?: MeshParamsInput,
    options: TileMeshOptions = {}
): TileMeshData {
    const p = resolveMeshParams(params);
    const builder = new MeshBuilder(p);
    const typeOf = new Map<string, FeatureType>(features.map((f) => [f.id, f.type]));
    const top = (surface: keyof MeshParams['heights']): number => p.baseHeight + p.heights[surface];
    const terrain = options.fields === 'terrain' && p.terrain.enabled && p.terrain.amplitude > 0;
    const flatten = terrain ? tileTerrainFlatten(geometry, p) : undefined;
    const field = terrain ? terrainFieldFor(p.terrain) : undefined;

    // Подложка: только стены по периметру, и только когда нужны (иначе их скрывают соседи)
    if (p.boundaryWalls && p.baseHeight > 0) {
        const square: Ring = [[-HALF, -HALF], [HALF, -HALF], [HALF, HALF], [-HALF, HALF]];
        builder.addWallsOnly('__base', 'base', square, p.baseHeight, 0);
    }

    // Поля: плоские (или вовсе без них, если их строит меш региона)
    if (options.fields !== 'none') {
        for (const { featureId, polygon } of collectFieldPolygons(geometry)) {
            if (field) {
                builder.addTerrainPolygon(featureId, polygon, top('field'), p.baseHeight, {
                    params: p.terrain,
                    field,
                    adjustHeight: flatten && ((x, z, y) => flattenTerrainHeight(flatten, x, z, y)),
                });
            } else builder.addPolygon(featureId, 'field', polygon, top('field'), p.baseHeight);
        }
    }

    // У дороги и площади одной высоты общее ребро среза остаётся в двух
    // крышках без внутренних стен. После булевой обрезки сверяем итоговое ребро.
    const plazaSeams = new Map<number, Edge[]>();
    for (const [featureId, multi] of geometry.clipping.clippedLines) {
        const line = geometry.tessellation.lines.get(featureId);
        const cuts = geometry.decorations.plazaCuts.get(featureId) ?? [];
        const seams: Edge[] = [];
        if (line && top('road') === top('plaza')) for (const cut of cuts) {
            const edge: Edge = [line.left[cut.index], line.right[cut.index]];
            if (!multi.some(polygon => polygon[0].some((a, i, ring) => sameEdge(a, ring[(i + 1) % ring.length], edge)))) continue;
            seams.push(edge);
            const plaza = plazaSeams.get(cut.plazaIndex);
            if (plaza) plaza.push(edge);
            else plazaSeams.set(cut.plazaIndex, [edge]);
        }
        if (line && multi.length === 1 && multi[0].length === 1) {
            const [from, to] = roadSectionRange(line, cuts);
            const ring = multi[0][0];
            const count = to - from + 1;
            // Срезы площадей оставляют порядок сечений. После настоящего
            // вычитания города или площади контур может иметь другую форму.
            if (count >= 2 && ring.length === 2 * count && ring.every((point, i) =>
                samePoint(point, i < count ? line.left[from + i] : line.right[to - (i - count)]))) {
                builder.addRoadRibbon(featureId, line, from, to, ring, top('road'), p.baseHeight, seams);
                continue;
            }
        }
        for (const polygon of multi) {
            builder.addPolygon(featureId, 'road', polygon, top('road'), p.baseHeight, seams);
        }
    }

    // Площади
    geometry.decorations.plazas.forEach((ring, i) => {
        builder.addPolygon(`__plaza_${i}`, 'plaza', [ring], top('plaza'), p.baseHeight, plazaSeams.get(i));
    });

    for (const [featureId, multi] of geometry.tessellation.areas) {
        if (typeOf.get(featureId) === 'monastery') continue;
        for (const polygon of multi) builder.addPolygon(featureId, 'city', polygon, top('city'), p.baseHeight);
    }

    const mesh = builder.finish();
    const monastery = geometry.monastery;
    const modelSites: TileModelSite[] = (geometry.junctionProps ?? []).map(site => ({ ...site, y: top('plaza') }));
    if (monastery) {
        const { featureId, size, turn } = monastery;
        modelSites.push({
            kind: 'monastery', id: featureId,
            group: { featureId, surface: 'monastery', start: 0, count: 0 },
            x: 0, y: terrainGroundY(p, monastery.groundLevel), z: 0,
            size, rotation: turn * 90,
        });
    }
    return modelSites.length ? { ...mesh, modelSites } : mesh;
}

// ============================================
// 🌿 МЕШ РЕГИОНА ПОЛЕЙ
// ============================================

/**
 * Один меш на регион полей. Полигоны — в МИРОВЫХ координатах доски (после поворота и сдвига тайлов),
 * ровно такими, какие даёт buildFieldRegions. Все полигоны региона попадают в одну группу
 * (featureId = regionId, surface = 'field'), поэтому по индексу треугольника узнаётся регион.
 *
 * Рельеф выключен — плоский верх, но всё равно общий для региона.
 */
export function buildFieldRegionMesh(
    polygons: readonly Polygon[],
    regionId: string,
    params?: MeshParamsInput,
    flattenAreas: readonly TerrainFlatten[] = []
): TileMeshData {
    const p = resolveMeshParams(params);
    const builder = new MeshBuilder(p);
    const top = p.baseHeight + p.heights.field;
    const tp = p.terrain;

    if (tp.enabled && tp.amplitude > 0) {
        const terrain: TerrainContext = {
            params: tp,
            field: terrainFieldFor(tp),
            adjustHeight: flattenAreas.length ? (x, z, y) => {
                for (const area of flattenAreas) y = flattenTerrainHeight(area, x, z, y);
                return y;
            } : undefined,
        };
        for (const polygon of polygons) builder.addTerrainPolygon(regionId, polygon, top, p.baseHeight, terrain);
    } else {
        for (const polygon of polygons) builder.addPolygon(regionId, 'field', polygon, top, p.baseHeight);
    }
    const mesh = builder.finish();
    // Запасной путь даёт заметно худшую сетку (неравномерную, «кашу»): пусть это не проходит молча
    if ((mesh.stats.terrainFallbacks ?? 0) > 0) {
        console.warn(
            `[terrain] регион ${regionId}: равномерная сетка не построилась (${mesh.stats.terrainFallbacks} полиг.), взят запасной путь`
        );
    }
    return mesh;
}

/**
 * Угол rotation.y (радианы) для тайла, повёрнутого на θ° по часовой стрелке в 2D.
 * Поворот в three вокруг Y: x' = x·cosφ + z·sinφ, z' = −x·sinφ + z·cosφ.
 * Чтобы совпасть с 2D (x' = x·cosθ − y·sinθ, y' = x·sinθ + y·cosθ при y = z), φ = −θ.
 */
export function tileYaw(rotationDegrees: number): number {
    return (-rotationDegrees * Math.PI) / 180;
}

/** Группа, в которую попадает треугольник с данным индексом (для hover/клика) */
export function findMeshGroup(mesh: TileMeshData, faceIndex: number): MeshGroup | null {
    const offset = faceIndex * 3;
    for (const group of mesh.groups) {
        if (offset >= group.start && offset < group.start + group.count) return group;
    }
    return null;
}

/**
 * Высота верхней поверхности в точке (x, z) локальных координат тайла (без поворота) —
 * например, чтобы поставить мипл на холм. Берётся самая высокая верхняя грань над точкой;
 * null — под точкой нет верха (вне тайла). Большие меши регионов индексируются по клеткам,
 * чтобы посадка природных пропсов не сканировала весь регион для каждого экземпляра.
 */
export function sampleMeshHeight(mesh: TileMeshData, x: number, z: number): number | null {
    const P = mesh.positions;
    const N = mesh.normals;
    const I = mesh.indices;
    let best: number | null = null;

    const candidates = I.length > 3000 ? meshHeightTriangles(mesh, x, z) : undefined;
    for (let index = 0; index < (candidates?.length ?? I.length / 3); index++) {
        const t = candidates ? candidates[index] : index * 3;
        const a = I[t], b = I[t + 1], c = I[t + 2];
        // Верхние грани — те, у которых нормали вершин смотрят вверх (у стен ny = 0)
        if (N[a * 3 + 1] <= 0.01 || N[b * 3 + 1] <= 0.01 || N[c * 3 + 1] <= 0.01) continue;

        const ax = P[a * 3], az = P[a * 3 + 2];
        const bx = P[b * 3], bz = P[b * 3 + 2];
        const cx = P[c * 3], cz = P[c * 3 + 2];
        const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
        if (Math.abs(det) < 1e-12) continue;

        const l1 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / det;
        const l2 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / det;
        const l3 = 1 - l1 - l2;
        const eps = -1e-6;
        if (l1 < eps || l2 < eps || l3 < eps) continue;

        const y = l1 * P[a * 3 + 1] + l2 * P[b * 3 + 1] + l3 * P[c * 3 + 1];
        if (best === null || y > best) best = y;
    }
    return best;
}

const heightCells = new WeakMap<TileMeshData, Map<string, number[]>>();
const HEIGHT_CELL = HALF;
const heightCell = (value: number) => Math.floor(value / HEIGHT_CELL);
const EMPTY_TRIANGLES: readonly number[] = [];

function meshHeightTriangles(mesh: TileMeshData, x: number, z: number): readonly number[] {
    let cells = heightCells.get(mesh);
    if (!cells) {
        cells = new Map();
        const { indices, positions, normals } = mesh;
        for (let t = 0; t < indices.length; t += 3) {
            const a = 3 * indices[t], b = 3 * indices[t + 1], c = 3 * indices[t + 2];
            if (normals[a + 1] <= 0.01 || normals[b + 1] <= 0.01 || normals[c + 1] <= 0.01) continue;
            // Сохраняем треугольник во всех ячейках его габарита,
            // включая край на стыке. Высоту по-прежнему даёт барицентрическая выборка.
            const minX = heightCell(Math.min(positions[a], positions[b], positions[c]) - 1e-4);
            const maxX = heightCell(Math.max(positions[a], positions[b], positions[c]) + 1e-4);
            const minZ = heightCell(Math.min(positions[a + 2], positions[b + 2], positions[c + 2]) - 1e-4);
            const maxZ = heightCell(Math.max(positions[a + 2], positions[b + 2], positions[c + 2]) + 1e-4);
            for (let col = minX; col <= maxX; col++) for (let row = minZ; row <= maxZ; row++) {
                const key = `${col},${row}`;
                const offsets = cells.get(key);
                if (offsets) offsets.push(t);
                else cells.set(key, [t]);
            }
        }
        heightCells.set(mesh, cells);
    }
    return cells.get(`${heightCell(x)},${heightCell(z)}`) ?? EMPTY_TRIANGLES;
}

// ============================================
// 📦 БАНДЛ ТАЙЛА
// ============================================

/** Всё, что нужно рендереру, интеракции и аудиту для одного тайла */
export interface TileBundle {
    readonly tileId: string;
    /** Эффективное зерно геометрии, которое можно использовать на другом клиенте. */
    readonly geometrySeed?: string;
    readonly features: readonly MeshFeature[];
    readonly geometry: TileGeometryResult;
    readonly mesh: TileMeshData;
    /** Споты мипла и щита по featureId (локальные координаты тайла без поворота) */
    readonly spots: ReadonlyMap<string, FeatureSpot>;
    /** Полигоны полей с владельцем — вход для сборки регионов (fieldRegions.ts) */
    readonly fieldPolygons: readonly FieldPolygonRef[];
    /** Меш тайла построен без полей: их рисует общий меш региона */
    readonly fieldsOmitted: boolean;
    /** Параметры меша, с которыми построен бандл (для сборки мешей регионов) */
    readonly meshParams: MeshParams;
    readonly roadCurbs?: ReadonlyMap<string, RoadCurbSegment>;
}

export function buildTileBundle(
    source: {
        readonly tileId: string;
        readonly geometrySeed?: string;
        readonly features: readonly MeshFeature[];
        readonly geometry: TileGeometryResult;
        readonly spots?: ReadonlyMap<string, FeatureSpot>;
    },
    params?: MeshParamsInput,
    roadDetails?: { readonly width: number; readonly curbs: RoadCurbParams },
): TileBundle {
    const meshParams = resolveMeshParams(params);
    // Рельеф включён — поля строятся общими мешами регионов, в тайле их быть не должно
    const fieldsOmitted = meshParams.terrain.enabled && meshParams.terrain.amplitude > 0;

    const details = roadDetails && buildTileRoadCurbs(source.geometry, meshParams, roadDetails.width,
        roadDetails.curbs, source.geometrySeed ?? source.tileId);
    const mesh = buildTileMesh(source.geometry, source.features, params, { fields: fieldsOmitted ? 'none' : 'flat' });
    const plazaCurbs = details?.plazaBlocks.length
        ? buildCurbMesh(details.plazaBlocks.map(block => ({ block })), (_, point) => point).mesh
        : undefined;
    return {
        tileId: source.tileId,
        geometrySeed: source.geometrySeed,
        features: source.features,
        geometry: source.geometry,
        mesh: plazaCurbs ? { ...mesh, plazaCurbs } : mesh,
        roadCurbs: details?.roads,
        spots: source.spots ?? new Map(),
        fieldPolygons: collectFieldPolygons(source.geometry),
        fieldsOmitted,
        meshParams,
    };
}
