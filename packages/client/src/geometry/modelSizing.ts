/** Перевод размеров GLB в мировые единицы доски. */
import { TILE_SIZE } from '@fiefdom/shared/game/constants';

export function scaleToSize(worldSize: number, modelSize: number): number {
    return worldSize / modelSize;
}

/** Без опорного габарита доля тайла масштабирует исходную модель целиком. */
export function modelWorldScale(tileFraction: number, modelSize = 1): number {
    return scaleToSize(tileFraction * TILE_SIZE, modelSize);
}
