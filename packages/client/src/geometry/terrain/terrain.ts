// packages/client/src/geometry/terrain/terrain.ts
// ============================================
// ⛰️ РЕЛЬЕФ ПОЛЕЙ: ФУНКЦИЯ ВЫСОТЫ В МИРОВЫХ КООРДИНАТАХ
// ============================================
// Чистый модуль (без three, React и DOM). Отвечает на вопрос:
// «насколько поверхность поля поднята в точке доски (x, z)?».
//
// 🌟 ОДИН ШУМ НА ВСЮ ДОСКУ
//   Высота — fBm на perlin.ts от МИРОВЫХ координат с единым seed доски. Поэтому
//   рельеф непрерывен через границы тайлов, не зависит от поворота тайла и одинаков
//   у всех регионов — ландшафт выглядит однородным. Никаких «швов» и специальных
//   профилей края тайла больше нет: поля соседних тайлов собираются в общий меш
//   региона (fieldRegions.ts), а шум просто считается в мировых координатах.
//
// 🎚 ЭЛЕВАЦИЯ — безразмерная величина 0..1. Высота в юнитах:
//    offset = amplitude · elevation · featureFactor(расстояние до дороги/города)
// ============================================
import { createFBM, createNoise2D } from '../math/perlin';

// ============================================
// ⚙️ ПАРАМЕТРЫ
// ============================================

export interface TerrainParams {
    /** Рельеф включён (выключен — поля плоские, как раньше) */
    enabled: boolean;
    /** Seed шума: один на доску. Другой seed — другой ландшафт */
    seed: string;
    /** Максимальный подъём поля над плоским уровнем (юниты) */
    amplitude: number;
    /** Частота шума (1/юнит): 0.03 ≈ три холма на тайл */
    frequency: number;
    octaves: number;
    lacunarity: number;
    gain: number;
    /** Степень кривой высоты: >1 — плоские низины и острые вершины, <1 — плато */
    contrast: number;
    /** Расстояние от рёбер дорог и городов, на котором рельеф затухает до 0 (юниты) */
    featureFade: number;
    /** Шаг сетки верха поля (юниты): рёбра треугольников ≈ этой длины. Меньше — детальнее и тяжелее */
    gridStep: number;
    /** Лимит вершин верха на площадь одного тайла (для региона из N тайлов лимит растёт в N раз) */
    maxVertices: number;
}

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));

// ============================================
// 🌊 ПОЛЕ ВЫСОТЫ
// ============================================

const smoothstep = (t: number): number => {
    const c = clamp(t, 0, 1);
    return c * c * (3 - 2 * c);
};

/** Шум Перлина ≈ [−0.7, 0.7] → [0, 1] */
const noiseTo01 = (n: number): number => clamp(0.5 + n * 0.7, 0, 1);

export interface TerrainField {
    /** Относительная высота 0..1 в точке доски (мировые координаты), без учёта дорог и городов */
    elevation(x: number, z: number): number;
}

/** Множитель 0..1 по расстоянию до ближайшего ребра дороги/города/площади */
export function featureFactor(distance: number, fade: number): number {
    return fade <= 0 ? 1 : smoothstep(distance / fade);
}

/** Создаёт поле высоты доски: чистая функция мировых координат */
export function createTerrainField(params: TerrainParams): TerrainField {
    const base = createFBM(createNoise2D(params.seed), params.octaves, params.lacunarity, params.gain);
    return {
        elevation(x: number, z: number): number {
            const v = noiseTo01(base(x * params.frequency, z * params.frequency));
            return Math.pow(v, params.contrast);
        },
    };
}

const terrainFieldCache = new Map<string, TerrainField>();

/** Поле высоты по параметрам (создание шума не бесплатно, а регионов много) */
export function terrainFieldFor(tp: TerrainParams): TerrainField {
    const key = `${tp.seed}|${tp.frequency}|${tp.octaves}|${tp.lacunarity}|${tp.gain}|${tp.contrast}`;
    let field = terrainFieldCache.get(key);
    if (!field) {
        if (terrainFieldCache.size > 16) terrainFieldCache.clear();
        field = createTerrainField(tp);
        terrainFieldCache.set(key, field);
    }
    return field;
}
