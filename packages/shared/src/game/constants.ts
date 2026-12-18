/** Общие игровые константы и интервалы, которые используют клиент и сервер. */
import { ANIMATION_TIMING } from './animationTiming';

// Размер тайла
export const TILE_SIZE = 100;

// Размер поля видимости в тайлах
export const WORLD_BOUNDS = {
    minX: -25,
    maxX: 25,
    minY: -25,
    maxY: 25,
};

// Длительность анимации одного региона (синхронизировано с --comp-reg-anim-completion)
export const COMPLITED_REGION_ANIMATION_DURATION = ANIMATION_TIMING.regionMs;

// Длительность анимации поворота превью-тайла
export const PREVIEW_ROTATION_DURATION = 300;

// Палитра цветов игроков
export const AVAILABLE_COLORS = [
    '#5989cb', // Синий
    '#ca6053', // Красный
    '#e0b448', // Жёлтый
    '#85aa68', // Зелёный
    '#a57bc3', // Фиолетовый
];

