// Параметры раскладки и роста городской застройки, общие для игры и песочницы.
// ============================================
// 🏘 ПАРАМЕТРЫ ЗАСТРОЙКИ ГОРОДОВ
// ============================================
// Пороги декора площадей и параметры застройки. Секция `town` файла geometryParams.json. Чистый модуль (без three и React).
//
// Что строится внутри завершённого города (townGeometry.ts):
//   • главная площадь — круг в точке polylabel (самая удалённая от границ точка города);
//   • улицы по диаграмме Вороного со сглаживанием Лапласа: главные (толстые) — от ворот
//     к площади, второстепенные — остальная сеть, прореженная случайно;
//   • домики вдоль улиц: параллелепипед + четырёхскатная пирамида, размеры слегка разные.
//
// Единицы — мировые (сторона тайла = 100). Высоты считаются от поверхности города вверх;
// `sink` — заглубление основания домика ниже поверхности.
//
// Параметры застройки НЕ входят в хэш бандлов тайлов (см. hashGeometryParams): ползунок
// не пересобирает геометрию тайлов.
// ============================================
import { easeOutBack } from '../walls/wallParams';

export interface TownSquareParams {
    /**
     * Порог размера города: меньше этой площади (в площадях тайла, 1 = 100×100) главной площади
     * нет вовсе. Улицы такого города сходятся к его центру (точке polylabel).
     */
    minCityArea: number;
    /** Размер города (в площадях тайла), с которого площадь достигает максимального радиуса */
    fullSizeArea: number;
    /** Радиус площади в городе размером `minCityArea`: от него радиус растёт с размером города */
    minRadius: number;
    /** Радиус площади в городе размером `fullSizeArea` и больше */
    maxRadius: number;
    /** Зазор между краем площади и домами */
    gap: number;
    /**
     * Длина радиального подъезда к площади в долях её радиуса. Сеть улиц обрезается по кольцу
     * R + подъезд, а каждый въезд на площадь — прямой радиальный отрезок от кольца до кромки.
     */
    approachRatio: number;
    /** Подъезд не короче этого: у маленькой площади он иначе вырождался бы в точку */
    approachMin: number;
    /** Подъезд не длиннее этого: у большой площади он иначе съел бы кварталы вокруг неё */
    approachMax: number;
    /**
     * Минимальная ширина прохода вокруг площади (вместе с подъездом) до границы застройки: улица и
     * ряд домов. Без прохода площадь в самом узком месте города перегородила бы его и отрезала
     * часть кварталов: площадь тогда уменьшается, а если совсем не помещается — не строится.
     */
    passWidth: number;
}

export interface TownStreetParams {
    /** Средний размер квартала: расстояние между узлами сети (чем меньше — тем гуще улицы) */
    blockSize: number;
    /** Доля второстепенных улиц, которые остаются после прореживания */
    keepFraction: number;
    /**
     * Итерации сглаживания Лапласа главных дорог. Сглаживаются первыми и сильнее всего:
     * точки маршрута от выхода из арки до закреплённого подъезда к площади.
     */
    mainSmoothing: number;
    /** Итерации сглаживания второстепенных улиц (после главных; их концы на главных дорогах не двигаются) */
    sideSmoothing: number;
    /**
     * Прямой участок главной дороги от арки ворот, перпендикулярно стене: к нему сглаживание не
     * прикасается. Дальше дорога сглаживается свободно, в том числе в зоне отступа у стены.
     */
    archRun: number;
    /** Минимальный угол между въездами на площадь (°): ворота не сходятся в одной точке кромки */
    entranceMinSep: number;
    /** Сколько вторичных улиц присоединяется к площади (без ворот — минимум два при наличии места) */
    maxRays: number;
    /** Минимальный угол между лучами и въездами (°) */
    raySep: number;
    /** Случайный изгиб улиц до сглаживания */
    wobble: number;
    mainWidth: number;
    sideWidth: number;
    /** Тупики короче этого у стены удаляются */
    minLength: number;
}

export interface TownHouseParams {
    /** Вероятность поставить дом в свободный слот (0–1) */
    fill: number;
    /** Общий множитель размеров домов */
    scale: number;
    widthMin: number;
    widthMax: number;
    depthMin: number;
    depthMax: number;
    wallHeightMin: number;
    wallHeightMax: number;
    roofHeightMin: number;
    roofHeightMax: number;
    /** Отступ фасада от кромки улицы */
    setback: number;
    gapMin: number;
    gapMax: number;
    /** Случайный поворот дома относительно улицы (°) */
    yawJitter: number;
    /** Смещение вершины крыши в долях размера дома (0 — строго по центру) */
    apexJitter: number;
    /** Свес крыши над стенами в долях размера дома */
    roofOverhang: number;
    /** Заглубление основания под поверхность города */
    sink: number;
    /** Дома по кругу вокруг главной площади */
    squareRing: boolean;
}

export interface TownSdfParams {
    /** Разрешение текстуры расстояний: текселей на единицу мира (2 — тексель 0.5) */
    texelsPerUnit: number;
    /** Предел стороны текстуры: у очень больших городов тексель укрупняется, чтобы уложиться */
    maxSize: number;

}

export interface TownCenterPropParams {
    wellMinRadius: number;
    fountainMinRadius: number;
}

export function resolveSquareProp(radius: number, params: TownCenterPropParams): 'fountain' | 'well' | null {
    if (radius >= params.fountainMinRadius) return 'fountain';
    if (radius >= params.wellMinRadius) return 'well';
    return null;
}

export interface TownParams {
    centerProps: TownCenterPropParams;
    /** Строить ли застройку вообще */
    enabled: boolean;
    /** Добавка к seed города: другая раскладка при том же составе города */
    seed: string;
    /** Отступ застройки от контура города (стена и башни его не занимают) */
    edgeInset: number;
    square: TownSquareParams;
    streets: TownStreetParams;
    houses: TownHouseParams;
    /** Отрисовка площади и улиц: плоскость с текстурой расстояний (одна на город), чёткий край при любом зуме */
    sdf: TownSdfParams;
}

/** Допустимые диапазоны (для ползунков песочницы) */
export const TOWN_PARAM_LIMITS = {
    edgeInset: { min: 2, max: 30 },
    square: {
        minCityArea: { min: 0, max: 5 },
        fullSizeArea: { min: 0.5, max: 20 },
        minRadius: { min: 2, max: 40 },
        maxRadius: { min: 4, max: 60 },
        gap: { min: 0, max: 10 },
        approachRatio: { min: 0, max: 2 },
        approachMin: { min: 0, max: 30 },
        approachMax: { min: 0, max: 40 },
        passWidth: { min: 0, max: 40 },
    },
    streets: {
        blockSize: { min: 12, max: 60 },
        keepFraction: { min: 0, max: 1 },
        mainSmoothing: { min: 0, max: 40 },
        sideSmoothing: { min: 0, max: 20 },
        archRun: { min: 0, max: 40 },
        entranceMinSep: { min: 0, max: 120 },
        maxRays: { min: 0, max: 8 },
        raySep: { min: 0, max: 120 },
        wobble: { min: 0, max: 5 },
        mainWidth: { min: 2, max: 20 },
        sideWidth: { min: 1, max: 12 },
        minLength: { min: 4, max: 60 },
    },
    houses: {
        fill: { min: 0, max: 1 },
        scale: { min: 0.4, max: 2.5 },
        size: { min: 2, max: 30 },
        height: { min: 1, max: 30 },
        setback: { min: 0, max: 8 },
        gap: { min: 0, max: 10 },
        yawJitter: { min: 0, max: 45 },
        apexJitter: { min: 0, max: 0.45 },
        roofOverhang: { min: 0, max: 0.4 },
        sink: { min: 0, max: 5 },
    },
    sdf: {
        texelsPerUnit: { min: 0.5, max: 8 },
        maxSize: { min: 256, max: 4096 },
    },
} as const;

/**
 * Ключ кэша мешей застройки. Анимация в него не входит: она не меняет геометрию,
 * а число частей роста (`buckets`) добавлено отдельно — от него зависит разбиение мешей.
 */
export const townParamsKey = (params: TownParams): string =>
    JSON.stringify(params);

// ============================================
// 🌱 РОСТ ИЗ ЗЕМЛИ
// ============================================

/** Линейный прогресс анимации (0–1) через `elapsedMs`; вне диапазона — 0 и 1 */
export function townProgressAt(elapsedMs: number, durationMs: number): number {
    if (elapsedMs <= 0) return 0;
    if (elapsedMs >= durationMs || durationMs <= 0) return 1;
    return elapsedMs / durationMs;
}

/**
 * Рост одного дома (0 — под землёй, 1 — полная высота) при линейном прогрессе `progress`.
 * `delay` — расстояние от площади, нормированное в 0–1; `stagger` — доля прогресса, на которую
 * растянута волна. При stagger = 0 все дома растут одновременно, как стены.
 */
export function townHouseGrowth(progress: number, delay: number, stagger: number): number {
    const span = Math.max(1 - stagger, 1e-6);
    const t = (progress - delay * stagger) / span;
    return easeOutBack(Math.min(1, Math.max(0, t)));
}
