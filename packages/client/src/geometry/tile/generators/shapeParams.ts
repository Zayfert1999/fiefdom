// packages/client/src/geometry/tile/generators/shapeParams.ts
// ============================================
// 🏗️ ПАРАМЕТРЫ ФОРМ: ГОРОД, МОНАСТЫРЬ, ДОРОГА
// ============================================
// Раньше эти числа были зашиты константами в генераторах
// (CITY_PARAMS, ROAD_PARAMS). Теперь они — часть
// geometryParams.json и передаются генераторам аргументом.
//
// Границы допустимых значений (SHAPE_PARAM_LIMITS) выбраны так, чтобы форма
// оставалась простой (без самопересечений) на любом тайле набора при любом
// одиночном значении из диапазона; тесты проверяют это на краях диапазонов.
// Они же задают минимумы и максимумы ползунков в песочнице.
//
// Модуль чистый: без зависимостей.
// ============================================

export interface CityShapeParams {
    /** Глубина «шапки» и выреза города, когда у вреза нет дороги (юниты от края тайла) */
    capDepth: number;
    /** Глубина выреза города под тупиковую дорогу (юниты от края тайла) */
    roadArcDepth: number;
    /** Изгиб диагональной границы города между соседними сторонами (юниты) */
    diagBulge: number;
}

export interface MonasteryShapeParams {
    /** Множитель для координат тайла, записанных в GLB в долях его стороны. */
    size: number;
    /** Доля амплитуды рельефа над номинальным уровнем поля. */
    groundLevel: number;
    flattenStrength: number;
    /** Ширина перехода к исходному рельефу за пределами габаритов модели. */
    flattenFade: number;
}

export interface RoadShapeParams {
    /** Ширина дороги (юниты) */
    width: number;
    /**
     * Радиус поворота дороги (юниты): дуга идёт от (0, R) до (R, 0), а у обоих краёв тайла
     * остаются прямые хвосты длиной 50 − R. Не меньше половины ширины + 15 (см.
     * roadCornerRadiusFloor): при меньшем радиусе внутренний край поворота самопересекается,
     * поэтому значение подтягивается автоматически.
     */
    cornerRadius: number;
    /**
     * Натяжение дуги: вынос контрольных точек в долях радиуса. 0.55 — круговая дуга,
     * меньше — «срезанный» угол, больше — «раздутый». Диапазон 0.45–0.65 безопасен при любой ширине.
     */
    cornerTension: number;
    /**
     * Заход тупиковой дороги под город. Вычитание контура города обрезает запас,
     * поэтому шум не оставляет щель у торца дороги.
     */
    endOverlap: number;
    /** Доля обычной ширины дороги у входа в монастырь. */
    entranceWidthRatio: number;
    /** Длина перехода к узкой тропе в единицах тайла. */
    entranceTaperLength: number;
}

export interface ShapeParams {
    city: CityShapeParams;
    monastery: MonasteryShapeParams;
    road: RoadShapeParams;
}

/** [минимум, максимум] каждого параметра */
export const SHAPE_PARAM_LIMITS: Readonly<{
    city: Record<keyof CityShapeParams, readonly [number, number]>;
    monastery: Record<keyof MonasteryShapeParams, readonly [number, number]>;
    road: Record<keyof RoadShapeParams, readonly [number, number]>;
}> = {
    city: { capDepth: [5, 45], roadArcDepth: [5, 45], diagBulge: [0, 45] },
    monastery: { size: [10, 80], groundLevel: [0, 1], flattenStrength: [0, 1], flattenFade: [1, 50] },
    // Ширина ограничена шумом оси: при lineAmplitude ~30 полоса шире ~28 на части сидов складывается сама
    // в себя (внутренний край самопересекается), до 24 — не наблюдалось ни разу.
    road: { width: [2, 24], cornerRadius: [5, 45], cornerTension: [0.45, 0.65], endOverlap: [0, 30], entranceWidthRatio: [0.2, 1], entranceTaperLength: [5, 40] },
};

/**
 * Наименьший допустимый радиус поворота дороги для данной ширины.
 * Проверено на сетке радиусов, натяжений и ширин: при радиусе ≥ ширина/2 + 15 и натяжении
 * 0.45–0.65 контур поворота остаётся простым, при меньшем радиусе внутренний край самопересекается.
 */
export function roadCornerRadiusFloor(width: number): number {
    return Math.min(SHAPE_PARAM_LIMITS.road.cornerRadius[1], width / 2 + 15);
}
