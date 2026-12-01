import type { Point, Polygon } from '@fiefdom/shared/core/geometry.types';
import { mod4, rotatePoint, type Side } from './generators/sides';

/** Порог входа в плоскости XZ относительно начала координат модели GLB. Фасад обращён в сторону +Z. */
const ENTRANCE: Point = [-0.2085, 0.323];

export type FoundationRect = readonly [Point, Point];

/** Границы основания в единицах модели. Используются, чтобы не ставить миплов внутри здания. */
const FOOTPRINT: FoundationRect = [[-0.3885, -0.323], [0.3885, 0.323]];

export const monasteryRoadInset = (size: number) => size * 0.025;

export function monasteryTurn(roadSide: Side | undefined): Side {
    return roadSide === undefined ? 0 : mod4(roadSide - 2);
}

export function monasteryEntrance(size: number, turn: Side): Point {
    return rotatePoint([ENTRANCE[0] * size, ENTRANCE[1] * size], turn);
}

export function monasteryFootprint(size: number, turn: Side, paddingX: number, paddingZ: number): FoundationRect {
    const [[minX, minZ], [maxX, maxZ]] = FOOTPRINT;
    return [
        rotatePoint([minX * size - paddingX, minZ * size - paddingZ], turn),
        rotatePoint([maxX * size + paddingX, maxZ * size + paddingZ], turn),
    ];
}

export function footprintPolygon([a, b]: FoundationRect): Polygon {
    return [[a, [b[0], a[1]], b, [a[0], b[1]]]];
}
