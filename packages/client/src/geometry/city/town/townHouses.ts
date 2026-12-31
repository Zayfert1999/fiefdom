/** Расставляет дома вдоль улиц и площади и задаёт масштаб их радиальной волны. */
import type { Point, Polygon } from '@fiefdom/shared/geometry/types';
import { pointInPolygon } from '../../math/pointInPolygon';
import { clamp, dist, lerp, segmentsNear, type Segment } from './townSpatial';
import type { TownParams } from './townParams';
import type { TownStreet, TownHouse, TownSquare } from './townGeometry';
import type { GateSpec, TowerSpec } from '../walls/wallLayout';

function unit(a: Point, b: Point): Point {
    const length = dist(a, b) || 1;
    return [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
}
interface Street {
    readonly pts: readonly Point[];
    readonly cum: readonly number[];
    readonly len: number;
    readonly width: number;
    readonly kind: 'main' | 'side';
}

function makeStreet(street: TownStreet): Street {
    const pts = street.points.map((p): Point => [p[0], p[1]]);
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i - 1], pts[i]));
    return { pts, cum, len: cum[cum.length - 1], width: street.width, kind: street.kind };
}

/** Точка и единичная касательная на расстоянии s вдоль улицы */
function along(st: Street, s: number): { p: Point; t: Point } {
    const d = clamp(s, 0, st.len);
    let i = 0;
    while (i < st.pts.length - 2 && st.cum[i + 1] < d) i++;
    const a = st.pts[i];
    const b = st.pts[i + 1];
    const l = st.cum[i + 1] - st.cum[i] || 1;
    const u = (d - st.cum[i]) / l;
    return { p: lerp(a, b, u), t: unit(a, b) };
}

interface Box {
    x: number;
    z: number;
    hw: number;
    hd: number;
    ux: number;
    uz: number;
    vx: number;
    vz: number;
}

function makeBox(x: number, z: number, w: number, d: number, yaw: number): Box {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    return { x, z, hw: w / 2, hd: d / 2, ux: c, uz: s, vx: -s, vz: c };
}

const toLocal = (o: Box, x: number, z: number): Point => [(x - o.x) * o.ux + (z - o.z) * o.uz, (x - o.x) * o.vx + (z - o.z) * o.vz];

/** Пересекаются ли два прямоугольника (с запасом m): теорема о разделяющей оси */
function boxesOverlap(a: Box, b: Box, m: number): boolean {
    const axes: Point[] = [
        [a.ux, a.uz],
        [a.vx, a.vz],
        [b.ux, b.uz],
        [b.vx, b.vz],
    ];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    for (const u of axes) {
        const ra = a.hw * Math.abs(u[0] * a.ux + u[1] * a.uz) + a.hd * Math.abs(u[0] * a.vx + u[1] * a.vz);
        const rb = b.hw * Math.abs(u[0] * b.ux + u[1] * b.uz) + b.hd * Math.abs(u[0] * b.vx + u[1] * b.vz);
        if (Math.abs(dx * u[0] + dz * u[1]) > ra + rb + m) return false;
    }
    return true;
}

interface HouseInput {
    readonly polygon: Polygon;
    readonly bounds: readonly Segment[];
    readonly towers: readonly TowerSpec[];
    readonly gates: readonly GateSpec[];
    readonly inset: number;
    readonly center: Point;
    readonly radius: number;
    readonly squares: readonly TownSquare[];
    readonly streets: readonly TownStreet[];
    readonly params: TownParams;
    readonly rnd: () => number;
}

export function placeHouses(input: HouseInput) {
    const { polygon, bounds, towers, gates, inset, center: c, radius: R, params, rnd } = input;
    const streets = input.streets.map(makeStreet);
    const H = params.houses;

    const streetSegments = streets.flatMap(street => street.pts.slice(1).map((b, i) => ({
        a: street.pts[i], b, radius: street.width / 2 + 0.6,
    })));
    const gateBoxes = gates.map(g => makeBox(g.cx, g.cz, g.width, g.depth, Math.atan2(g.pz, g.px)));

    const placed: { box: Box; house: Omit<TownHouse, 'delay'> }[] = [];
    const between = (min: number, max: number): number => min + rnd() * (max - min);

    const fits = (o: Box): boolean => {
        if (!pointInPolygon([o.x, o.z], polygon) || bounds.some(([a, b]) => boxNearSegment(o, a, b, inset))) return false;
        if (input.squares.some(q => boxPointGap(o, [q.x, q.z]) < q.radius + params.square.gap)) return false;
        if (towers.some(tower => boxPointGap(o, [tower.x, tower.z]) < tower.radius + 0.6)) return false;
        if (gateBoxes.some(gate => boxesOverlap(o, gate, 0.6))) return false;
        if (streetSegments.some(({ a, b, radius }) => boxNearSegment(o, a, b, radius))) return false;
        for (const other of placed) if (boxesOverlap(o, other.box, 0.8)) return false;
        return true;
    };

    const roll = (x: number, z: number, yaw: number, w: number, d: number): { box: Box; house: Omit<TownHouse, 'delay'> } => ({
        box: makeBox(x, z, w * (1 + H.roofOverhang), d * (1 + H.roofOverhang), yaw),
        house: {
            x,
            z,
            yaw,
            width: w,
            depth: d,
            wallHeight: between(H.wallHeightMin, H.wallHeightMax) * H.scale,
            roofHeight: between(H.roofHeightMin, H.roofHeightMax) * H.scale,
            apexU: (rnd() - 0.5) * 2 * H.apexJitter * w,
            apexV: (rnd() - 0.5) * 2 * H.apexJitter * d,
            tone: 0.9 + rnd() * 0.2,
            roof: Math.floor(rnd() * 3),
        },
    });

    const size = (): [number, number] => [between(H.widthMin, H.widthMax) * H.scale, between(H.depthMin, H.depthMax) * H.scale];

    const walk = (st: Street, side: 1 | -1): void => {
        let s = 3;
        while (s < st.len) {
            const [w, d] = size();
            const a = along(st, s + w / 2);
            const off = st.width / 2 + H.setback + d * (1 + H.roofOverhang) / 2;
            const yaw = Math.atan2(a.t[1], a.t[0]) + (rnd() - 0.5) * 2 * ((H.yawJitter * Math.PI) / 180);
            const item = roll(a.p[0] - a.t[1] * side * off, a.p[1] + a.t[0] * side * off, yaw, w, d);
            const ok = fits(item.box);
            if (ok && rnd() < H.fill) {
                placed.push(item);
                s += w + between(H.gapMin, H.gapMax);
            } else {
                s += ok ? w + H.gapMin : 3;
            }
        }
    };

    /** Порядок роста «волной»: расстояние от центра, нормированное в 0–1 */
    const finish = () => {
        let far = 1;
        for (const p of placed) far = Math.max(far, Math.hypot(p.house.x - c[0], p.house.z - c[1]));
        return {
            distance: far,
            houses: placed.map((p) => ({ ...p.house, delay: Math.hypot(p.house.x - c[0], p.house.z - c[1]) / far })),
        };
    };

    // Сначала главные улицы, потом кольцо у площади, затем остальные
    const mainCount = streets.filter((s) => s.kind === 'main').length;
    for (let i = 0; i < mainCount; i++) {
        walk(streets[i], -1);
        walk(streets[i], 1);
    }

    if (H.squareRing && R > 0) {
        let th = rnd() * Math.PI * 2;
        const end = th + Math.PI * 2;
        while (th < end) {
            const [w, d] = size();
            const rho = R + params.square.gap + d * (1 + H.roofOverhang) / 2 + 0.3;
            const item = roll(c[0] + Math.cos(th) * rho, c[1] + Math.sin(th) * rho, th + Math.PI / 2, w, d);
            if (fits(item.box) && rnd() < H.fill) placed.push(item);
            th += (w + H.gapMin + rnd() * 1.5) / rho;
        }
    }

    for (let i = mainCount; i < streets.length; i++) {
        walk(streets[i], -1);
        walk(streets[i], 1);
    }

    return finish();
}


function boxPointGap(box: Box, p: Point): number {
    const [x, z] = toLocal(box, p[0], p[1]);
    return Math.hypot(Math.max(0, Math.abs(x) - box.hw), Math.max(0, Math.abs(z) - box.hd));
}

/** В осях дома проверяем весь прямоугольник свеса и всю полосу препятствия. */
function boxNearSegment(box: Box, a: Point, b: Point, radius: number): boolean {
    const reach = Math.hypot(box.hw, box.hd) + radius;
    if (box.x + reach < Math.min(a[0], b[0]) || box.x - reach > Math.max(a[0], b[0]) ||
        box.z + reach < Math.min(a[1], b[1]) || box.z - reach > Math.max(a[1], b[1])) return false;
    const p = toLocal(box, a[0], a[1]), q = toLocal(box, b[0], b[1]);
    const inside = ([x, z]: Point) => Math.abs(x) <= box.hw && Math.abs(z) <= box.hd;
    if (inside(p) || inside(q)) return true;
    const corners: readonly Point[] = [[-box.hw, -box.hd], [box.hw, -box.hd], [box.hw, box.hd], [-box.hw, box.hd]];
    return corners.some((c, i) => segmentsNear(p, q, c, corners[(i + 1) % corners.length], radius));
}
