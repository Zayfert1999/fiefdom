// packages/client/src/geometry/city/walls/wallParams.ts
// ============================================
// 🏰 ПАРАМЕТРЫ ГОРОДСКИХ СТЕН
// ============================================
// Секция `walls` файла geometryParams.json. Чистый модуль (без three и React).
//
// Единицы — мировые (сторона тайла = 100). Высоты считаются от поверхности города
// вверх; `sink` — на сколько основание заглублено ниже поверхности, чтобы на неровностях
// полей у границы города не оставалось щелей.
//
// Параметры стен НЕ входят в хэш бандлов тайлов (см. hashGeometryParams): ползунок стены
// не пересобирает геометрию тайлов.
// ============================================

export interface WallBodyParams {
    /** Толщина стены */
    width: number;
    /** Высота стены над поверхностью города */
    height: number;
    /** Заглубление основания под поверхность */
    sink: number;
    /** Углы поворота контура мягче порога сглаживаются, острее — остаются чёткими (°) */
    creaseAngle: number;
}

export interface TowerParams {
    radius: number;
    height: number;
    /** Число граней цилиндра */
    segments: number;
}

export interface GateParams {
    /**
     * Длина ворот вдоль стены: расстояние между осями боковых башен.
     * Не меньше, чем проём + два радиуса башни + стойка (иначе башни перекрыли бы проход).
     */
    width: number;
    /** Высота воротной арки-блока над поверхностью */
    height: number;
    /** Ширина проёма */
    archWidth: number;
    /** Полная высота проёма (прямые стенки + полукруглый свод) */
    archHeight: number;
    /** Сколько граней у свода */
    archSegments: number;
    /** На сколько ворота толще стены (суммарно, по половине с каждой стороны) */
    extraDepth: number;
    /** Боковые башни ворот */
    towerRadius: number;
    towerHeight: number;
}

export interface MerlonParams {
    enabled: boolean;
    /** Длина зубца вдоль стены */
    width: number;
    /** Желаемый просвет между зубцами (реальный подгоняется под длину участка) */
    gap: number;
    height: number;
    /** Толщина зубца в долях толщины стены */
    depth: number;
}

export interface WallParams {
    /** Строить ли стены вообще */
    enabled: boolean;
    /** Обносить стеной и внутренние кольца города (вокруг полей и монастырей внутри него) */
    innerRings: boolean;
    wall: WallBodyParams;
    tower: TowerParams;
    gate: GateParams;
    merlon: MerlonParams;
}

/** Допустимые диапазоны (для ползунков песочницы) */
export const WALL_PARAM_LIMITS = {
    wall: {
        width: { min: 0.5, max: 30 },
        height: { min: 1, max: 80 },
        sink: { min: 0, max: 10 },
        creaseAngle: { min: 0, max: 180 },
    },
    tower: { radius: { min: 1, max: 30 }, height: { min: 1, max: 120 }, segments: { min: 6, max: 48 } },
    gate: {
        width: { min: 4, max: 110 },
        height: { min: 2, max: 80 },
        archWidth: { min: 1, max: 40 },
        archHeight: { min: 1, max: 78 },
        archSegments: { min: 3, max: 24 },
        extraDepth: { min: 0, max: 20 },
        towerRadius: { min: 1, max: 30 },
        towerHeight: { min: 1, max: 120 },
    },
    merlon: {
        width: { min: 0.5, max: 20 },
        gap: { min: 0.3, max: 20 },
        height: { min: 0.3, max: 20 },
        depth: { min: 0.1, max: 1 },
    },
} as const;

/** Ключ меша учитывает размеры и форму стены. Тайминг роста читает слой рендера. */
export const wallParamsKey = ({ wall, tower, gate, merlon, innerRings }: WallParams): string =>
    JSON.stringify([wall, tower, gate, merlon, innerRings]);

// ============================================
// 🌱 РОСТ ИЗ ЗЕМЛИ
// ============================================

/** easeOutBack: небольшой «перелёт» в конце, как будто стена садится на место */
export function easeOutBack(t: number): number {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    const x = t;
    const c1 = 1.2;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

/**
 * Степень роста стен (0 — под землёй, 1 — полная высота) через `elapsedMs` после начала анимации.
 * Вне диапазона [0, durationMs] даёт 0 и 1 соответственно.
 */
export function wallGrowthAt(elapsedMs: number, durationMs: number): number {
    if (elapsedMs <= 0) return 0;
    if (elapsedMs >= durationMs || durationMs <= 0) return 1;
    return easeOutBack(elapsedMs / durationMs);
}
