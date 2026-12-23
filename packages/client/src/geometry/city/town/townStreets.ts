/** Строит маршруты от ворот, второстепенные улицы Вороного и их общие перекрёстки. */
import type { Point } from '@fiefdom/shared/geometry/types';
import { DelaunayMesh } from '../../math/delaunay';
import { ringBounds } from '../../math/ringOverlap';
import type { TownSquare, TownStreet } from './townGeometry';
import type { TownParams } from './townParams';
import type { ResolvedCityGate } from '../walls/wallLayout';
import { dist, lerp, pointGap, projection, segmentHit, segmentsNear } from './townSpatial';

type Bounds = readonly [number, number, number, number];
type Clear = (a: Point, b: Point, width: number) => boolean;
type Site = readonly [number, number, number];
const EPS = 1e-5;
const edgeKey = (a: number, b: number) => a < b ? `${a}:${b}` : `${b}:${a}`;
const offset = (p: Point, dir: Point, length: number): Point => [p[0] + dir[0] * length, p[1] + dir[1] * length];
const same = (a: Point, b: Point): boolean => Math.abs(a[0] - b[0]) < EPS && Math.abs(a[1] - b[1]) < EPS;

/** У общей вершины полосы могут перекрываться, но лучи не должны идти в одну сторону. */
function acute(joint: Point, a: Point, b: Point): boolean {
    return (a[0] - joint[0]) * (b[0] - joint[0]) + (a[1] - joint[1]) * (b[1] - joint[1]) >
        0.8 * dist(joint, a) * dist(joint, b);
}

/** У перекрёстка допустима общая вершина, а наложение двух лучей запрещено. */
function streetConflict(a: Point, b: Point, c: Point, d: Point): boolean {
    if (same(a, c) || same(a, d)) return pointGap(a, b, same(a, c) ? d : c) <= EPS ||
        pointGap(c, d, b) <= EPS;
    if (same(b, c) || same(b, d)) return pointGap(a, b, same(b, c) ? d : c) <= EPS ||
        pointGap(c, d, a) <= EPS;
    return segmentsNear(a, b, c, d, EPS);
}

interface Triangle {
    readonly vertices: readonly [number, number, number];
    readonly center: Point;
}

function triangulate(sites: readonly Site[], bb: Bounds): Triangle[] {
    const mesh = new DelaunayMesh(...bb);
    const ids: number[] = [];
    sites.forEach(([x, z], site) => {
        const index = mesh.insert(x, z);
        if (index >= 0) ids[index] = site;
    });
    const indices = mesh.triangles();
    const triangles: Triangle[] = [];
    for (let i = 0; i < indices.length; i += 3) {
        const [a, b, c] = [ids[indices[i]], ids[indices[i + 1]], ids[indices[i + 2]]];
        const [x, z] = sites[a];
        const ux = sites[b][0] - x, uz = sites[b][1] - z;
        const vx = sites[c][0] - x, vz = sites[c][1] - z;
        const determinant = 2 * (ux * vz - uz * vx);
        if (Math.abs(determinant) < 1e-9) continue;
        const u2 = ux * ux + uz * uz, v2 = vx * vx + vz * vz;
        triangles.push({
            vertices: [a, b, c],
            center: [x + (u2 * vz - v2 * uz) / determinant, z + (ux * v2 - vx * u2) / determinant],
        });
    }
    return triangles;
}

function triangleEdges(triangles: readonly Triangle[]): Map<string, Triangle[]> {
    const edges = new Map<string, Triangle[]>();
    for (const triangle of triangles) {
        const v = triangle.vertices;
        for (let i = 0; i < 3; i++) {
            const key = edgeKey(v[i], v[(i + 1) % 3]);
            const incident = edges.get(key);
            if (incident) incident.push(triangle);
            else edges.set(key, [triangle]);
        }
    }
    return edges;
}

/** У неограниченной ячейки нет центроида, её сайт остаётся на месте. */
function relaxSites(sites: readonly Site[], triangles: readonly Triangle[]): Site[] {
    const fans: Point[][] = sites.map(() => []);
    const hull = new Set<number>();
    for (const triangle of triangles) {
        for (const v of triangle.vertices) fans[v].push(triangle.center);
    }
    for (const [key, adjacent] of triangleEdges(triangles)) {
        if (adjacent.length === 1) for (const id of key.split(':')) hull.add(Number(id));
    }
    return sites.map((site, index) => {
        const [x, z, spacing] = site;
        const fan = fans[index];
        if (hull.has(index) || fan.length < 3) return site;
        fan.sort((a, b) => Math.atan2(a[1] - z, a[0] - x) - Math.atan2(b[1] - z, b[0] - x));
        let area2 = 0, cx = 0, cz = 0;
        fan.forEach(([px, pz], i) => {
            const [qx, qz] = fan[(i + 1) % fan.length];
            const cross = (px - x) * (qz - z) - (qx - x) * (pz - z);
            area2 += cross;
            cx += (px + qx - 2 * x) * cross;
            cz += (pz + qz - 2 * z) * cross;
        });
        if (Math.abs(area2) < EPS) return site;
        const dx = cx / (3 * area2), dz = cz / (3 * area2);
        return Math.hypot(dx, dz) < spacing ? [x + dx, z + dz, spacing] : site;
    });
}

/** Ограничивает длинные рёбра Вороного реальными габаритами города до дискретизации. */
function boundSegment(a: Point, b: Point, bb: Bounds): readonly [Point, Point] | undefined {
    let from = 0, to = 1;
    for (const axis of [0, 1] as const) {
        const delta = b[axis] - a[axis];
        if (Math.abs(delta) < EPS) {
            if (a[axis] < bb[axis] || a[axis] > bb[axis + 2]) return;
            continue;
        }
        const l = (bb[axis] - a[axis]) / delta;
        const r = (bb[axis + 2] - a[axis]) / delta;
        from = Math.max(from, Math.min(l, r));
        to = Math.min(to, Math.max(l, r));
    }
    if (to > from) return [lerp(a, b, from), lerp(a, b, to)];
}

/** A* строит переходы той же ширины, что и прямой маршрут. Диагонали проверяются целиком. */
export function routeTownStreet(a: Point, b: Point, width: number, clear: Clear, bb: Bounds): Point[] | undefined {
    if (clear(a, b, width)) return [a, b];
    const step = Math.max(3, (bb[2] - bb[0]) / 180, (bb[3] - bb[1]) / 180);
    const nx = Math.ceil((bb[2] - bb[0]) / step) + 1;
    const nz = Math.ceil((bb[3] - bb[1]) / step) + 1;
    const position = (i: number): Point => [bb[0] + (i % nx) * step, bb[1] + Math.floor(i / nx) * step];
    const nearby = (p: Point) => {
        const x = Math.round((p[0] - bb[0]) / step);
        const z = Math.round((p[1] - bb[1]) / step);
        const result: number[] = [];
        for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
            if (x + dx >= 0 && x + dx < nx && z + dz >= 0 && z + dz < nz) result.push(x + dx + (z + dz) * nx);
        }
        return result;
    };
    const goals = new Set(nearby(b).filter(i => clear(position(i), b, width)));
    if (!goals.size) return;
    const open = new Set(nearby(a).filter(i => clear(a, position(i), width)));
    const score = new Map([...open].map(i => [i, dist(a, position(i))]));
    const previous = new Map<number, number>();
    const closed = new Set<number>();

    while (open.size) {
        let current = -1, best = Infinity;
        for (const i of open) {
            const value = score.get(i)! + dist(position(i), b);
            if (value < best) { best = value; current = i; }
        }
        const p = position(current);
        if (goals.has(current)) {
            const path = [b];
            for (let i: number | undefined = current; i !== undefined; i = previous.get(i)) path.push(position(i));
            path.push(a);
            path.reverse();
            const simplified = [a];
            for (let i = 0; i < path.length - 1;) {
                let j = path.length - 1;
                while (j > i + 1 && !clear(path[i], path[j], width)) j--;
                simplified.push(path[j]);
                i = j;
            }
            return simplified;
        }
        open.delete(current);
        closed.add(current);
        for (const next of nearby(p)) {
            if (closed.has(next)) continue;
            const q = position(next);
            const g = score.get(current)! + dist(p, q);
            if (g < (score.get(next) ?? Infinity) && clear(p, q, width)) {
                previous.set(next, current);
                score.set(next, g);
                open.add(next);
            }
        }
    }
}

interface Edge {
    readonly a: number;
    readonly b: number;
    readonly kind: TownStreet['kind'];
    readonly width: number;
    readonly fixed: boolean;
}
interface Line {
    readonly a: Point;
    readonly b: Point;
    readonly kind: TownStreet['kind'];
    readonly width: number;
    readonly fixed?: boolean;
}

/** Сглаживание и wobble проходят одинаковую проверку двух целых смежных полос. */
function smooth(path: Point[], width: number, iterations: number, clear: Clear, place: (p: Point) => Point): void {
    const move = (i: number, next: Point) => {
        const a = path[i - 1], b = path[i + 1];
        if (!clear(a, next, width) || !clear(next, b, width)) return;
        for (let j = 0; j + 1 < path.length; j++) {
            if (j === i - 1 || j === i) continue;
            if (streetConflict(a, next, path[j], path[j + 1])) return;
            if (streetConflict(next, b, path[j], path[j + 1])) return;
        }
        path[i] = next;
    };
    for (let i = 1; i + 1 < path.length; i++) move(i, place(path[i]));
    for (let step = 0; step < iterations; step++) {
        const prev = [...path];
        for (let i = 1; i + 1 < path.length; i++) move(i, lerp(prev[i], lerp(prev[i - 1], prev[i + 1], 0.5), 0.45));
    }
}

function subdivide(points: readonly Point[], step: number): Point[] {
    const path = [points[0]];
    for (let i = 1; i < points.length; i++) {
        const a = points[i - 1], b = points[i];
        const count = Math.ceil(dist(a, b) / step);
        for (let j = 1; j <= count; j++) path.push(j === count ? b : lerp(a, b, j / count));
    }
    return path;
}

type MainChain = { path: Point[]; width: number; fixed?: boolean };
type Join = { point: Point; chain: MainChain; segment: number };

export function gateMouth(gate: ResolvedCityGate, streets: TownParams['streets']): Point {
    const width = Math.min(streets.mainWidth, gate.archWidth);
    return offset(gate.position, gate.inward, Math.max(streets.archRun, gate.depth / 2 + width / 2 + 1));
}

function firstJoin(path: readonly Point[], network: readonly MainChain[], target?: Join) {
    for (let i = 1; i < path.length; i++) {
        let join: Join | undefined;
        let first = Infinity;
        for (const chain of network) for (let j = 1; !chain.fixed && j < chain.path.length; j++) {
            const a = chain.path[j - 1], b = chain.path[j];
            const hit = segmentHit(path[i - 1], path[i], a, b);
            if (!hit || hit[0] >= first) continue;
            first = hit[0];
            const point = hit[1] <= EPS ? a : hit[1] >= 1 - EPS ? b : lerp(a, b, hit[1]);
            join = { point, chain, segment: j };
        }
        join ??= i === path.length - 1 ? target : undefined;
        if (join) {
            const prefix = path.slice(0, i);
            if (!same(prefix[prefix.length - 1], join.point)) prefix.push(join.point);
            return { path: prefix, join };
        }
    }
    return { path, join: undefined };
}

function splitMain(join: Join, network: MainChain[]) {
    const { chain, point, segment } = join;
    const before = chain.path.slice(0, segment);
    const after = chain.path.slice(segment);
    if (!same(before[before.length - 1], point)) before.push(point);
    if (!same(after[0], point)) after.unshift(point);
    if (before.length < 2 || after.length < 2) return;
    chain.path = before;
    network.push({ ...chain, path: after });
}

function withJoin(chain: MainChain, join?: Join): MainChain {
    if (chain !== join?.chain || chain.path.some(p => same(p, join.point))) return chain;
    const path = [...chain.path];
    path.splice(join.segment, 0, join.point);
    return { ...chain, path };
}

function clearOfMain(a: Point, b: Point, width: number, chain: MainChain, joints: readonly Point[]): boolean {
    const gap = (width + chain.width) / 2;
    for (let i = 1; i < chain.path.length; i++) {
        const c = chain.path[i - 1], d = chain.path[i];
        if (!segmentsNear(a, b, c, d, gap)) continue;
        if (streetConflict(a, b, c, d)) return false;
        const joint = joints.find(p => pointGap(a, b, p) < gap * 1.8 && pointGap(c, d, p) < gap * 1.8);
        if (!joint) return false;
        if (same(a, joint) && ((same(c, joint) && acute(joint, b, d)) || (same(d, joint) && acute(joint, b, c)))) return false;
        if (same(b, joint) && ((same(c, joint) && acute(joint, a, d)) || (same(d, joint) && acute(joint, a, c)))) return false;
    }
    return true;
}

/** Каждая новая ветвь присоединяется ровно один раз, поэтому магистрали образуют дерево. */
function buildMainNetwork(
    input: StreetNetworkInput, outsideSquare: Clear, wobble: (p: Point) => Point, angles: number[],
): MainChain[] {
    const { center, radius, approach, params, gates, clear, polygonBounds, warnings } = input;
    const S = params.streets;
    const width = S.mainWidth;
    const network: MainChain[] = [];
    const stubs = gates.map(gate => {
        const mouth = gateMouth(gate, S);
        const stub = { path: [gate.position, mouth], width: Math.min(width, gate.archWidth), fixed: true };
        return { gate, mouth, stub };
    }).sort((a, b) => dist(a.mouth, center) - dist(b.mouth, center));

    for (const { gate, mouth, stub } of stubs) {
        if (!outsideSquare(mouth, mouth, width)) {
            warnings.push(`ворота ${gate.id}: тесный выход из прохода`);
            continue;
        }
        const angle = Math.atan2(mouth[1] - center[1], mouth[0] - center[0]);
        const targets: { point: Point; cost: number; join?: Join; rim?: Point; angle?: number }[] = [];
        for (const chain of network) {
            if (chain.fixed) continue;
            for (let i = 1; i < chain.path.length; i++) {
                const a = chain.path[i - 1], b = chain.path[i];
                const t = projection(a, b, mouth);
                for (const fraction of new Set([t, 0.25, 0.5, 0.75])) {
                    const point = fraction <= EPS ? a : fraction >= 1 - EPS ? b : lerp(a, b, fraction);
                    if (!outsideSquare(point, point, width)) continue;
                    targets.push({ point, cost: dist(point, mouth), join: { point, chain, segment: i } });
                }
            }
        }
        for (const turn of radius ? [0, 1, -1, 2, -2, 4, -4, 6, -6, 8, -8, 12] : [0]) {
            const heading = angle + turn * Math.PI / 12;
            const dir: Point = [Math.cos(heading), Math.sin(heading)];
            const point = radius ? offset(center, dir, radius + Math.max(approach, width / 2) + 0.5) : center;
            const rim = radius ? offset(center, dir, radius) : undefined;
            if (rim && (!clear(point, rim, width) || !network.every(chain => clearOfMain(point, rim, width, chain, [])))) continue;
            targets.push({ point, rim, angle: heading, cost: dist(point, mouth) + (network.length ? S.blockSize * 0.8 : 0) });
        }
        targets.sort((a, b) => a.cost - b.cost);
        const accept = (points: readonly Point[], target: typeof targets[number]) => {
            const { path, join } = firstJoin(points, network, target.join);
            const end = path[path.length - 1];
            if (path.length < 2) return false;
            const joints = join || !radius ? [end] : [];
            const joined = network.map(chain => withJoin(chain, join));
            for (let i = 1; i < path.length; i++) {
                const a = path[i - 1], b = path[i];
                if (!outsideSquare(a, b, width)) return false;
                if (!joined.every(chain => clearOfMain(a, b, width, chain, joints))) return false;
                for (const entry of stubs) {
                    if (!clearOfMain(a, b, width, entry.stub, entry.stub === stub ? [mouth] : joints)) return false;
                }
            }
            if (join) splitMain(join, network);
            else if (target.rim) {
                network.push({ path: subdivide([target.point, target.rim], 3), width, fixed: true });
                angles.push(target.angle!);
            }
            network.push({ path: [...path], width });
            return true;
        };
        const direct = targets.some(target => accept([mouth, target.point], target));
        if (!direct) {
            // Сначала проверяем дешёвые прямые варианты. A* ограничен лучшими целями обоих типов.
            const fallback: typeof targets = [];
            for (const target of targets) {
                if (fallback.filter(t => !!t.join === !!target.join).length >= (target.join ? 2 : 3) ||
                    fallback.some(t => !!t.join === !!target.join && dist(t.point, target.point) < width)) continue;
                fallback.push(target);
            }
            const routed = fallback.some(target => {
                const joints = target.join || !radius ? [target.point] : [];
                const joined = network.map(chain => withJoin(chain, target.join));
                const streetClear: Clear = (a, b, w) => outsideSquare(a, b, w) &&
                    joined.every(chain => clearOfMain(a, b, w, chain, joints)) &&
                    stubs.every(entry => clearOfMain(a, b, w, entry.stub, entry.stub === stub ? [mouth] : joints));
                const path = routeTownStreet(mouth, target.point, width, streetClear, polygonBounds);
                return path && accept(path, target);
            });
            if (!routed) warnings.push(`ворота ${gate.id}: нет маршрута до площади`);
        }
        network.push(stub);
    }

    for (const chain of network) if (!chain.fixed) chain.path = subdivide(chain.path, 3);
    for (const chain of network) {
        if (chain.fixed) continue;
        const ends = [chain.path[0], chain.path[chain.path.length - 1]];
        const neighbors = network.filter(other => other !== chain).map(other => ({
            other, joints: ends.filter(p => same(p, other.path[0]) || same(p, other.path[other.path.length - 1])),
        }));
        smooth(chain.path, width, S.mainSmoothing, (a, b, w) => outsideSquare(a, b, w) &&
            neighbors.every(({ other, joints }) => clearOfMain(a, b, w, other, joints)), wobble);
    }
    return network;
}

interface StreetNetworkInput {
    readonly polygonBounds: Bounds;
    readonly center: Point;
    readonly radius: number;
    readonly approach: number;
    readonly gates: readonly ResolvedCityGate[];
    readonly params: TownParams;
    readonly clear: Clear;
    readonly squareClear: (center: Point, radius: number) => boolean;
    readonly rnd: () => number;
    readonly warnings: string[];
}

export function buildTownStreets(input: StreetNetworkInput): { streets: TownStreet[]; squares: TownSquare[] } {
    const { polygonBounds: bb, center, radius, approach, params, clear, rnd } = input;
    const S = params.streets;
    const ring = radius + approach;
    const outsideMain: Clear = (a, b, width) =>
        (!radius || pointGap(a, b, center) + EPS >= Math.max(ring, radius + width / 2)) && clear(a, b, width);
    const wobble = (p: Point): Point => [p[0] + (rnd() - 0.5) * S.wobble, p[1] + (rnd() - 0.5) * S.wobble];
    const lines: Line[] = [];
    const addPath = (path: readonly Point[], kind: Line['kind'], width: number, fixed?: boolean) => {
        for (let i = 1; i < path.length; i++) if (dist(path[i - 1], path[i]) > EPS) {
            lines.push({ a: path[i - 1], b: path[i], kind, width, fixed });
        }
    };
    const angles: number[] = [];
    const angleAt = (p: Point) => Math.atan2(p[1] - center[1], p[0] - center[0]);
    const direction = (angle: number): Point => [Math.cos(angle), Math.sin(angle)];
    const separated = (angle: number, separation: number) => angles.every(a =>
        Math.cos(a - angle) < Math.cos(separation * Math.PI / 180) + EPS);

    const main = buildMainNetwork(input, outsideMain, wobble, angles);
    const squares: TownSquare[] = [];
    const degree = new Map<Point, number>();
    for (const { path } of main) for (const end of [path[0], path[path.length - 1]]) {
        degree.set(end, (degree.get(end) ?? 0) + 1);
    }
    for (const [p, count] of degree) {
        if (count < 3 || (!radius && same(p, center))) continue;
        const min = S.mainWidth * 0.75;
        const max = Math.min(S.mainWidth * 1.5, S.blockSize * 0.4, radius ? radius * 0.75 : params.square.maxRadius);
        const fits = (r: number) => input.squareClear(p, r + params.square.passWidth) &&
            (!radius || dist(p, center) >= r + ring + S.sideWidth) &&
            squares.every(q => dist(p, [q.x, q.z]) >= r + q.radius + S.sideWidth) &&
            main.every(({ path, width }) => same(p, path[0]) || same(p, path[path.length - 1]) ||
                path.every((a, i) => !i || pointGap(path[i - 1], a, p) >= r + width / 2));
        if (max < min || !fits(min)) continue;
        let lo = min, hi = max;
        for (let i = 0; i < 6; i++) {
            const mid = (lo + hi) / 2;
            if (fits(mid)) lo = mid;
            else hi = mid;
        }
        squares.push({ x: p[0], z: p[1], radius: lo, kind: 'secondary' });
    }
    const outsideSquare: Clear = (a, b, width) => outsideMain(a, b, width) &&
        squares.every(q => pointGap(a, b, [q.x, q.z]) + EPS >= q.radius + width / 2);
    for (const { path, width } of main) addPath(path, 'main', width, true);
    const mainCount = lines.length;
    const sideGap = Math.min(S.blockSize * 0.18, (S.mainWidth + S.sideWidth) / 2);
    const pendingSnaps: [Point, Point][] = [];
    const addSide = (a: Point, b: Point) => {
        // Если конец Вороного почти касается магистрали, продлеваем его
        // до оси по нормали. Остальные пересечения будут узлами при разрезании.
        const snap = (p: Point): Point => {
            let nearest = p, best = sideGap;
            for (let i = 0; i < mainCount; i++) {
                const line = lines[i];
                const q = lerp(line.a, line.b, projection(line.a, line.b, p));
                const gap = dist(p, q);
                if (gap < best && outsideSquare(p, q, S.sideWidth)) { nearest = q; best = gap; }
            }
            return nearest;
        };
        const start = snap(a), end = snap(b);
        addPath([a, b], 'side', S.sideWidth);
        if (!same(a, start)) pendingSnaps.push([a, start]);
        if (!same(b, end)) pendingSnaps.push([b, end]);
    };

    // Сайты покрывают и удалённые части города. Полоса сайтов за
    // габаритами замыкает ячейки у краёв и даёт конечные рёбра Вороного.
    const block = S.blockSize;
    const margin = block * 1.3;
    const domain: Bounds = [bb[0] - margin, bb[1] - margin, bb[2] + margin, bb[3] + margin];
    const area = (bb[2] - bb[0]) * (bb[3] - bb[1]);
    const size = Math.max(block, Math.sqrt(area / 270));
    const cityRadius = Math.sqrt(area / Math.PI) || 1;
    let sites: Site[] = [];
    const trials = Math.min(5000, Math.ceil(45 * (domain[2] - domain[0]) * (domain[3] - domain[1]) / (size * size)));
    for (let i = 0; i < trials && sites.length < 420; i++) {
        const x = domain[0] + rnd() * (domain[2] - domain[0]);
        const z = domain[1] + rnd() * (domain[3] - domain[1]);
        const r = size * (0.62 + 0.42 * Math.min(1.2, dist(center, [x, z]) / cityRadius));
        if (sites.every(([sx, sz, sr]) => Math.hypot(sx - x, sz - z) >= Math.min(r, sr))) sites.push([x, z, r]);
    }
    for (let i = 0; i < 2; i++) sites = relaxSites(sites, triangulate(sites, domain));

    for (const adjacent of triangleEdges(triangulate(sites, domain)).values()) {
        if (adjacent.length !== 2) continue;
        const section = boundSegment(adjacent[0].center, adjacent[1].center, bb);
        if (!section) continue;
        const [a, b] = section;
        // Сначала выделяем непрерывные допустимые интервалы, затем
        // проверяем каждую принятую полосу целиком, включая отверстия.
        const steps = Math.max(1, Math.ceil(dist(a, b) / 2));
        let start: Point | undefined;
        let end: Point | undefined;
        for (let i = 0; i < steps; i++) {
            const p = lerp(a, b, i / steps);
            const q = lerp(a, b, (i + 1) / steps);
            if (outsideSquare(p, q, S.sideWidth)) { start ??= p; end = q; continue; }
            if (start && end) addSide(start, end);
            start = end = undefined;
        }
        if (start && end) addSide(start, end);
    }
    for (const [a, b] of pendingSnaps) {
        if (!lines.slice(mainCount).some(other => streetConflict(a, b, other.a, other.b))) {
            addPath([a, b], 'side', S.sideWidth);
        }
    }

    // Узлы в местах фактических пересечений, в том числе когда Вороной
    // пересекает магистраль посередине её сегмента.
    const splits: number[][] = lines.map(() => [0, 1]);
    lines.forEach((line, i) => {
        if (i < mainCount) return;
        for (let j = 0; j < mainCount; j++) {
            const other = lines[j];
            const hit = segmentHit(line.a, line.b, other.a, other.b);
            if (hit) { splits[i].push(hit[0]); splits[j].push(hit[1]); }
        }
    });
    const points: Point[] = [];
    const nodes = new Map<string, number>();
    const edges: Edge[] = [];
    const unique = new Set<string>();
    const node = (p: Point) => {
        const key = `${Math.round(p[0] / EPS)},${Math.round(p[1] / EPS)}`;
        const index = nodes.get(key);
        if (index !== undefined) return index;
        nodes.set(key, points.length);
        return points.push(p) - 1;
    };
    const add = (a: number, b: number, kind: Line['kind'], width: number, fixed = false) => {
        const key = edgeKey(a, b);
        if (a === b || unique.has(key)) return;
        unique.add(key);
        edges.push({ a, b, kind, width, fixed });
    };
    lines.forEach(({ a, b, kind, width, fixed }, i) => {
        const values = splits[i].sort((x, y) => x - y);
        for (let j = 1; j < values.length; j++) if (values[j] - values[j - 1] > EPS) {
            add(node(lerp(a, b, values[j - 1])), node(lerp(a, b, values[j])), kind, width, fixed);
        }
    });

    const mainEdges = edges.filter(edge => edge.kind === 'main');
    const mainNodes = new Set(mainEdges.flatMap(edge => [edge.a, edge.b]));
    const mainSections = mainEdges.map(({ a, b, width }) => ({ path: [points[a], points[b]], width }));
    const groups: { bounds: ReturnType<typeof ringBounds>; sections: MainChain[] }[] = [];
    for (let i = 0; i < mainSections.length; i += 8) {
        const sections = mainSections.slice(i, i + 8);
        groups.push({ bounds: ringBounds(sections.flatMap(section => section.path)), sections });
    }
    const compatibleWithMain = (a: Point, b: Point, width: number, joints: readonly Point[]) => {
        const gap = (S.mainWidth + width) / 2;
        const minX = Math.min(a[0], b[0]) - gap, maxX = Math.max(a[0], b[0]) + gap;
        const minZ = Math.min(a[1], b[1]) - gap, maxZ = Math.max(a[1], b[1]) + gap;
        return groups.every(({ bounds, sections }) => maxX < bounds.minX || minX > bounds.maxX ||
            maxZ < bounds.minY || minZ > bounds.maxY || sections.every(section => clearOfMain(a, b, width, section, joints)));
    };
    const sideJoints = (a: number, b: number) => [a, b].filter(i => mainNodes.has(i)).map(i => points[i]);
    // Удаляем параллельные полосы и острые примыкания до расчёта связности.
    const usable = edges.filter(edge => edge.kind === 'main' ||
        compatibleWithMain(points[edge.a], points[edge.b], edge.width, sideJoints(edge.a, edge.b)));
    edges.length = 0;
    edges.push(...usable);
    unique.clear();
    edges.forEach(({ a, b }) => unique.add(edgeKey(a, b)));

    const parents = points.map((_, i) => i);
    const root = (i: number): number => {
        while (parents[i] !== i) { parents[i] = parents[parents[i]]; i = parents[i]; }
        return i;
    };
    const unite = (a: number, b: number) => { parents[root(a)] = root(b); };
    edges.forEach(({ a, b }) => unite(a, b));
    const components = new Map<number, number[]>();
    for (const i of new Set(edges.flatMap(edge => [edge.a, edge.b]))) {
        const key = root(i), members = components.get(key) ?? [];
        members.push(i);
        components.set(key, members);
    }

    // Единственный этап подключения. Сначала разрешённые подъезды к
    // площади, затем краткие перемычки между оставшимися компонентами.
    const connected = new Set(components.size ? [root(0)] : []);
    for (const edge of edges) if (edge.kind === 'main') connected.add(root(edge.a));
    const clearJunction = (a: number, b: number) => outsideSquare(points[a], points[b], S.sideWidth) &&
        compatibleWithMain(points[a], points[b], S.sideWidth, sideJoints(a, b)) &&
        !edges.some(edge => streetConflict(points[a], points[b], points[edge.a], points[edge.b]));
    if (radius) {
        let count = mainCount ? S.maxRays : Math.max(2, S.maxRays);
        const candidates = [...components.values()].flat().filter(i => !mainNodes.has(i))
            .sort((a, b) => dist(points[a], center) - dist(points[b], center));
        for (const a of candidates) {
            if (!count) break;
            const p = points[a], angle = angleAt(p);
            if (dist(p, center) > ring + block * 0.6 || !separated(angle, S.raySep)) continue;
            const dir = direction(angle);
            const rim = offset(center, dir, radius);
            // Подъезд идёт строго по радиусу и не может пересечь другую улицу.
            if (!clear(p, rim, S.sideWidth) || !compatibleWithMain(p, rim, S.sideWidth, []) ||
                squares.some(q => pointGap(p, rim, [q.x, q.z]) < q.radius + S.sideWidth / 2) || edges.some(edge =>
                edge.a !== a && edge.b !== a && segmentsNear(p, rim, points[edge.a], points[edge.b], EPS))) continue;
            const radial = subdivide([p, rim], 4).map(node);
            for (let i = 1; i < radial.length; i++) add(radial[i - 1], radial[i], 'side', S.sideWidth, true);
            connected.add(root(a));
            angles.push(angle);
            count--;
        }
    }

    const bridges: { a: number; b: number; distance: number }[] = [];
    const componentIds = [...components.keys()];
    componentIds.forEach((id, i) => {
        for (const other of componentIds.slice(i + 1)) for (const a of components.get(id)!) for (const b of components.get(other)!) {
            const distance = dist(points[a], points[b]);
            if (distance <= block * 1.6) bridges.push({ a, b, distance });
        }
    });
    bridges.sort((a, b) => a.distance - b.distance);
    for (const { a, b } of bridges) {
        const ra = root(a), rb = root(b);
        if (ra === rb || (connected.has(ra) && connected.has(rb)) || !clearJunction(a, b)) continue;
        add(a, b, 'side', S.sideWidth);
        if (connected.has(ra)) connected.add(rb);
        unite(a, b);
    }

    // Короткое ребро цикла можно убрать. Остов защищает связность, а
    // keepFraction сохраняет часть дополнительных связей для кварталов.
    parents.length = points.length;
    for (const i of points.keys()) parents[i] = i;
    const kept: Edge[] = [];
    const incident: Edge[][] = points.map(() => []);
    const narrowLoop = ({ a, b, width }: Edge) => {
        // Для локального цикла площадь / полупериметр оценивает ширину
        // квартала. Длинные обходы через соседние кварталы здесь не нужны.
        const queue = [{ at: a, length: 0, area2: 0 }];
        const visited = new Set([a]);
        const origin = points[a];
        const limit = 3 * S.blockSize;
        for (const { at, length, area2 } of queue) {
            if (at === b) return Math.abs(area2) < (length + dist(points[a], points[b])) * Math.max(width, sideGap);
            const p = points[at];
            for (const edge of incident[at]) {
                const next = edge.a === at ? edge.b : edge.a;
                const q = points[next];
                const total = length + dist(p, q);
                if (visited.has(next) || total > limit) continue;
                visited.add(next);
                queue.push({ at: next, length: total, area2: area2 +
                    (p[0] - origin[0]) * (q[1] - origin[1]) - (p[1] - origin[1]) * (q[0] - origin[0]) });
            }
        }
        return false;
    };
    for (const edge of [...edges].sort((a, b) => Number(b.fixed) - Number(a.fixed) ||
        dist(points[b.a], points[b.b]) - dist(points[a.a], points[a.b]))) {
        if (edge.fixed || root(edge.a) !== root(edge.b) || (!narrowLoop(edge) && rnd() < S.keepFraction)) {
            unite(edge.a, edge.b);
            kept.push(edge);
            incident[edge.a].push(edge);
            incident[edge.b].push(edge);
        }
    }

    const seen = new Set<Edge>();
    const chains: { path: Point[]; edge: Edge }[] = [];
    const continueAt = (i: number, edge: Edge) => incident[i].length === 2 && incident[i].every(e =>
        e.kind === edge.kind && e.width === edge.width && e.fixed === edge.fixed);
    const follow = (start: number, first: Edge) => {
        const path = [points[start]];
        let at = start;
        let edge = first;
        while (!seen.has(edge)) {
            seen.add(edge);
            at = edge.a === at ? edge.b : edge.a;
            path.push(points[at]);
            if (!continueAt(at, edge)) break;
            edge = incident[at].find(e => e !== edge)!;
        }
        const leaf = incident[start].length === 1 || incident[at].length === 1;
        if (!first.fixed && leaf && path.slice(1).reduce((sum, p, i) => sum + dist(p, path[i]), 0) < S.minLength) return;
        chains.push({ path, edge: first });
    };
    incident.forEach((list, i) => list.forEach(edge => {
        if (!seen.has(edge) && !continueAt(i, edge)) follow(i, edge);
    }));
    for (const edge of kept) if (!seen.has(edge)) follow(edge.a, edge);

    // Перекрёстки и защищённые маршруты остаются на месте. Вторая фаза
    // проверяет смещения относительно текущей геометрии соседних улиц.
    const envelopes = chains.map(chain => {
        if (!chain.edge.fixed) chain.path = subdivide(chain.path, 5);
        return { chain, bounds: ringBounds(chain.path) };
    });
    for (const chain of chains) {
        if (chain.edge.fixed) continue;
        // Лаплас двигает вершину выпуклой комбинацией. После первого
        // wobble цепочка остаётся в исходных габаритах плюс его амплитуда.
        const pad = S.wobble / 2 + EPS;
        const joints = [chain.path[0], chain.path[chain.path.length - 1]];
        const valid: Clear = (a, b, width) => {
            if (!outsideSquare(a, b, width) || !compatibleWithMain(a, b, width, joints)) return false;
            const minX = Math.min(a[0], b[0]) - pad, maxX = Math.max(a[0], b[0]) + pad;
            const minZ = Math.min(a[1], b[1]) - pad, maxZ = Math.max(a[1], b[1]) + pad;
            for (const { chain: other, bounds } of envelopes) {
                if (other === chain || maxX < bounds.minX || minX > bounds.maxX || maxZ < bounds.minY || minZ > bounds.maxY) continue;
                for (let i = 1; i < other.path.length; i++) {
                    if (streetConflict(a, b, other.path[i - 1], other.path[i])) return false;
                }
            }
            return true;
        };
        smooth(chain.path, chain.edge.width, S.sideSmoothing, valid, wobble);
    }
    const streets = chains.map(({ path, edge }) => ({ points: path, width: edge.width, kind: edge.kind }))
        .sort((a, b) => Number(b.kind === 'main') - Number(a.kind === 'main'));
    return { streets, squares };
}
