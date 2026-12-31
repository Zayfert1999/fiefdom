/**
 * Размещение монастыря в локальных координатах тайла. Габариты и якоря
 * приходят из загрузчика GLB в виде чисел, пригодных для 2D и 3D.
 */
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import type { Point, Polygon } from '@fiefdom/shared/geometry/types';
import type { TileFeature } from '@fiefdom/shared/game/types';
import { centerSides, mod4, rotatePoint, type Side } from '../generators/sides';
import type { ModelMetadata } from '../types';

/** При нескольких тупиках сохраняем прежний приоритет сторон: север, восток, юг, запад. */
export function monasteryRoad(features: readonly TileFeature[]): { id: string; side: Side } | undefined {
    let road: { id: string; side: Side } | undefined;
    for (const feature of features) {
        if (feature.type !== 'road') continue;
        const sides = centerSides(feature);
        if (sides.length === 1 && (!road || sides[0] < road.side)) road = { id: feature.id, side: sides[0] };
    }
    return road;
}
export function monasteryTurn(roadSide: Side | undefined): Side {
    // В исходном положении фасад смотрит на юг (+Z). Без дороги оставляем этот поворот.
    return roadSide === undefined ? 0 : mod4(roadSide - 2);
}

export const modelWorldScale = (scale: number): number => TILE_SIZE * scale;

export function monasteryEntrance(metadata: ModelMetadata, worldScale: number, turn: Side): Point | undefined {
    const anchor = metadata.anchors.Anchor_Entrance;
    return anchor && rotatePoint([anchor[0] * worldScale, anchor[2] * worldScale], turn);
}

export const monasteryRoadInset = (worldScale: number) => worldScale * 0.025;

/** Проекция габаритов нужна для 2D и для выбора свободного места под мипла поля. */
export function modelFootprint(metadata: ModelMetadata, worldScale: number, turn: Side): Polygon {
    const { min, max } = metadata.bounds;
    const corners: Point[] = [[min[0], min[2]], [max[0], min[2]], [max[0], max[2]], [min[0], max[2]]];
    return [corners.map(([x, z]) => rotatePoint([x * worldScale, z * worldScale], turn))];
}
