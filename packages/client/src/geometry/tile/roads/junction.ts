/** Собирает контур перекрёстка из фиксированных поперечников дорог, заданных портами тайла. */
import type { TileFeature } from '@fiefdom/shared/game/types';
import type { AreaGeometry, OutlineSegment, Point } from '@fiefdom/shared/geometry/types';
import { centerSides, getPortPoint, HALF, mod4, type Side, type TileContext } from '../generators/sides';
import type { TessellatedLine } from '../tessellate';

export interface JunctionParams {
    depth: number;
    cornerRadius: number;
}

export interface JunctionCut {
    readonly roadId: string;
    readonly atStart: boolean;
    readonly index: number;
}

export interface Junction {
    readonly center: Point;
    readonly geometry: AreaGeometry;
    readonly cuts: readonly JunctionCut[];
}

interface Arm {
    readonly side: Side;
    readonly dir: Point;
    readonly plus: Point;
    readonly minus: Point;
    readonly reach: number;
    readonly halfWidth: number;
    readonly cut: JunctionCut;
}

const move = ([x, y]: Point, [dx, dy]: Point, distance: number): Point =>
    [x + dx * distance, y + dy * distance];

/** Однопортовые дороги с центральным тупиком делят узел визуально, сохраняя собственные регионы. */
export function junctionPorts(features: readonly TileFeature[], context: TileContext, entranceId?: string) {
    const ports = features.flatMap(feature => {
        if (feature.type !== 'road' || feature.id === entranceId) return [];
        const [side, second] = centerSides(feature);
        return side !== undefined && second === undefined && !context.cityArcSides.has(side)
            ? [{ id: feature.id, side }] : [];
    }).sort((a, b) => a.side - b.side);
    return ports.length >= 3 && new Set(ports.map(port => port.side)).size === ports.length ? ports : [];
}

export function junctionDepth(halfWidth: number, { depth, cornerRadius }: JunctionParams): number {
    return Math.min(HALF - 1, Math.max(depth, halfWidth + cornerRadius + 1));
}

export function generateJunction(
    ports: ReturnType<typeof junctionPorts>,
    lines: ReadonlyMap<string, TessellatedLine>,
    params: JunctionParams,
): Junction | undefined {
    if (!ports.length) return undefined;
    const minReach = Math.max(...ports.map(({ id }) => lines.get(id)!.halfWidth));
    const depth = junctionDepth(minReach, params);
    const arms: Arm[] = ports.map(({ id, side }) => {
        const line = lines.get(id)!;
        const [x, y] = getPortPoint(side * 3 + 1);
        const dir: Point = [x / HALF, y / HALF];
        let index = line.center.length - 2;
        while (index > 0 && Math.hypot(...line.center[index]) < depth - 0.1) index--;
        return {
            side, dir, cut: { roadId: id, index, atStart: false },
            plus: line.right[index], minus: line.left[index],
            reach: Math.hypot(...line.center[index]), halfWidth: line.halfWidth,
        };
    });
    if (arms.some(arm => arm.cut.index === 0 || arm.reach <= minReach)) {
        throw new Error('Для поперечников перекрёстка недостаточно места');
    }

    const outline: OutlineSegment[] = [];
    for (const [i, arm] of arms.entries()) {
        const next = arms[(i + 1) % arms.length];
        outline.push({ type: 'line', to: arm.plus });
        if (mod4(next.side - arm.side) === 1) {
            // У ортогональных портов ширина соседней дороги задаёт положение внутреннего угла.
            const corner = move(arm.plus, arm.dir, next.halfWidth - arm.reach);
            const radius = Math.max(0, Math.min(params.cornerRadius, arm.reach - next.halfWidth, next.reach - arm.halfWidth));
            if (radius > 0) {
                if (radius < arm.reach - next.halfWidth) outline.push({ type: 'line', to: move(corner, arm.dir, radius) });
                outline.push({ type: 'quadratic', cp: corner, to: radius < next.reach - arm.halfWidth ? move(corner, next.dir, radius) : next.minus });
                if (radius >= next.reach - arm.halfWidth) continue;
            } else {
                outline.push({ type: 'line', to: corner });
            }
        }
        if (i < arms.length - 1) outline.push({ type: 'line', to: next.minus });
    }
    outline.push({ type: 'close' });
    return { center: [0, 0], geometry: { kind: 'area', start: arms[0].minus, outline }, cuts: arms.map(arm => arm.cut) };
}
