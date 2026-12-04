/** Строит маршруты от ворот, второстепенные улицы Вороного и их общие перекрёстки. */
import type { Point } from '@fiefdom/shared/geometry/types';
import { DelaunayMesh } from '../../math/delaunay';
import { ringBounds } from '../../math/ringOverlap';
import type { TownStreet } from './townGeometry';
import type { TownParams } from './townParams';
import type { ResolvedCityGate } from '../walls/wallLayout';
import { dist, lerp, pointGap, segmentHit, segmentsNear } from './townSpatial';

type Bounds = readonly [number, number, number, number];
type Clear = (a: Point, b: Point, width: number) => boolean;
type Site = readonly [number, number, number];
const EPS = 1e-5;
const edgeKey = (a: number, b: number) => a < b ? `${a}:${b}` : `${b}:${a}`;
const offset = (p: Point, dir: Point, length: number): Point => [p[0] + dir[0] * length, p[1] + dir[1] * length];
const same = (a: Point, b: Point): boolean => Math.abs(a[0] - b[0]) < EPS && Math.abs(a[1] - b[1]) < EPS;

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
function route(a: Point, b: Point, width: number, clear: Clear, bb: Bounds): Point[] | undefined {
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
            if (j !== i - 2 && segmentsNear(a, next, path[j], path[j + 1], EPS)) return;
            if (j !== i + 1 && segmentsNear(next, b, path[j], path[j + 1], EPS)) return;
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

interface StreetNetworkInput {
    readonly polygonBounds: Bounds;
    readonly center: Point;
    readonly radius: number;
    readonly approach: number;
    readonly gates: readonly ResolvedCityGate[];
    readonly params: TownParams;
    readonly clear: Clear;
    readonly rnd: () => number;
    readonly warnings: string[];
}

export function buildTownStreets(input: StreetNetworkInput): TownStreet[] {
    const { polygonBounds: bb, center, radius, approach, gates, params, clear, rnd, warnings } = input;
    const S = params.streets;
    const ring = radius + approach;
    const outsideSquare: Clear = (a, b, width) =>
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

    // У арки учитываем ширину проёма и глубину блока. Узкая горловина
    // может примыкать к более широкой магистрали после выхода за башни.
    for (const gate of gates) {
        const width = Math.min(S.mainWidth, gate.archWidth);
        const desired = Math.max(S.archRun, gate.depth / 2 + width / 2 + 1);
        const mouth = offset(gate.position, gate.inward, desired);
        if (!outsideSquare(mouth, mouth, S.mainWidth)) {
            warnings.push(`ворота ${gate.id}: тесный выход из прохода`);
            continue;
        }
        const angle = angleAt(mouth);
        const step = Math.PI / 12;
        const offsets = [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6, 8, -8, 12];
        let path: Point[] | undefined;
        let rim: Point | undefined;
        for (const n of radius ? offsets : [0]) {
            const entrance = angle + n * step;
            if (radius && !separated(entrance, S.entranceMinSep)) continue;
            // Сторона подхода чуть дальше кольца позволяет войти по
            // касательной или по обходу, не пересекая запретный диск.
            const dir = direction(entrance);
            const end = radius ? offset(center, dir, Math.max(ring, radius + S.mainWidth / 2) + 0.5) : center;
            path = route(mouth, end, S.mainWidth, outsideSquare, bb);
            if (!path) continue;
            if (radius) {
                angles.push(entrance);
                rim = offset(center, dir, radius);
            }
            break;
        }
        addPath([gate.position, mouth], 'main', width, true);
        if (!path) {
            warnings.push(`ворота ${gate.id}: нет маршрута до площади`);
            continue;
        }
        const axis = subdivide(path, 3);
        smooth(axis, S.mainWidth, S.mainSmoothing, outsideSquare, wobble);
        addPath(axis, 'main', S.mainWidth, true);
        if (rim) addPath(subdivide([axis[axis.length - 1], rim], 3), 'main', S.mainWidth, true);
    }
    const mainCount = lines.length;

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
            if (start && end) addPath([start, end], 'side', S.sideWidth);
            start = end = undefined;
        }
        if (start && end) addPath([start, end], 'side', S.sideWidth);
    }

    // Узлы в местах фактических пересечений, в том числе когда Вороной
    // пересекает магистраль посередине её сегмента.
    const splits: number[][] = lines.map(() => [0, 1]);
    lines.forEach((line, i) => {
        for (let j = 0; j < Math.min(i, mainCount); j++) {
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

    const parents = points.map((_, i) => i);
    const root = (i: number): number => {
        while (parents[i] !== i) { parents[i] = parents[parents[i]]; i = parents[i]; }
        return i;
    };
    const unite = (a: number, b: number) => { parents[root(a)] = root(b); };
    edges.forEach(({ a, b }) => unite(a, b));
    const components = new Map<number, number[]>();
    for (const i of points.keys()) {
        const key = root(i), members = components.get(key) ?? [];
        members.push(i);
        components.set(key, members);
    }

    // Единственный этап подключения. Сначала разрешённые подъезды к
    // площади, затем краткие перемычки между оставшимися компонентами.
    const connected = new Set(components.size ? [root(0)] : []);
    for (const edge of edges) if (edge.kind === 'main') connected.add(root(edge.a));
    const clearJunction: Clear = (a, b, width) => outsideSquare(a, b, width) &&
        !edges.some(edge => streetConflict(a, b, points[edge.a], points[edge.b]));
    if (radius) {
        let count = mainCount ? S.maxRays : Math.max(2, S.maxRays);
        const candidates = [...points.keys()].sort((a, b) => dist(points[a], center) - dist(points[b], center));
        for (const a of candidates) {
            if (!count) break;
            const p = points[a], angle = angleAt(p);
            if (dist(p, center) > ring + block * 0.6 || !separated(angle, S.raySep)) continue;
            const dir = direction(angle);
            const rim = offset(center, dir, radius);
            // Подъезд идёт строго по радиусу и не может пересечь другую улицу.
            if (!clear(p, rim, S.sideWidth) || edges.some(edge =>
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
        if (ra === rb || (connected.has(ra) && connected.has(rb)) || !clearJunction(points[a], points[b], S.sideWidth)) continue;
        add(a, b, 'side', S.sideWidth);
        if (connected.has(ra)) connected.add(rb);
        unite(a, b);
    }

    // Короткое ребро цикла можно убрать. Остов защищает связность, а
    // keepFraction сохраняет часть дополнительных связей для кварталов.
    parents.length = points.length;
    for (const i of points.keys()) parents[i] = i;
    const kept: Edge[] = [];
    for (const edge of [...edges].sort((a, b) => Number(b.fixed) - Number(a.fixed) ||
        dist(points[b.a], points[b.b]) - dist(points[a.a], points[a.b]))) {
        if (edge.fixed || root(edge.a) !== root(edge.b) || rnd() < S.keepFraction) {
            unite(edge.a, edge.b);
            kept.push(edge);
        }
    }

    const incident: Edge[][] = points.map(() => []);
    for (const edge of kept) { incident[edge.a].push(edge); incident[edge.b].push(edge); }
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
        const valid: Clear = (a, b, width) => {
            if (!outsideSquare(a, b, width)) return false;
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
    return chains.map(({ path, edge }) => ({ points: path, width: edge.width, kind: edge.kind }))
        .sort((a, b) => Number(b.kind === 'main') - Number(a.kind === 'main'));
}
