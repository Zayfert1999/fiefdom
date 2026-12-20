/** Общие игровые константы и интервалы, которые используют клиент и сервер. */
import { ANIMATION_TIMING } from './animationTiming';

export const TILE_SIZE = 100;

// Допустимые координаты клеток доски.
export const WORLD_BOUNDS = {
    minX: -25,
    maxX: 25,
    minY: -25,
    maxY: 25,
};

export const COMPLITED_REGION_ANIMATION_DURATION = ANIMATION_TIMING.regionMs;

export const PREVIEW_ROTATION_DURATION = 300;

export const AVAILABLE_COLORS = [
    '#5989cb', // Синий
    '#ca6053', // Красный
    '#e0b448', // Жёлтый
    '#85aa68', // Зелёный
    '#a57bc3', // Фиолетовый
];

