// packages/client/src/geometry/tile/roads/road.ts
// ============================================
// 🛤️ ГЕНЕРАЦИЯ ДОРОГИ ПО ПОРТАМ (ЧИСТЫЕ ФОРМЫ)
// ============================================
// Генератор строит эталонные формы БЕЗ рандомизации.
// Органическая неровность добавляется пост-процессором.
//
//   2 противоположных порта → прямая
//   2 соседних порта        → поворот
//   1 порт                  → тупик
//   тупик к зданию          → подход к якорю входа
//
// Правило стыковки: дорога входит в сторону тайла
// строго перпендикулярно и в её центре.
// Подход к якорю распределяет поперечный сдвиг между двумя дугами.
// ============================================
import type {
  LineGeometry,
  PathSegment,
  Point,
} from '@fiefdom/shared/geometry/types';
import type { TileFeature } from '@fiefdom/shared/game/types';
import { DEFAULT_SHAPE_PARAMS, type RoadShapeParams } from '../generators/shapeParams';
import {
  HALF,
  centerSides,
  mod4,
  rotatePoint,
  type Side,
  type TileContext,
} from '../generators/sides';

// ============================================
// ⚙️ ПАРАМЕТРЫ ФОРМЫ
// ============================================
/** @deprecated Значения по умолчанию. Используйте DEFAULT_SHAPE_PARAMS.road или параметры из geometryParams.json */
export const ROAD_PARAMS = DEFAULT_SHAPE_PARAMS.road;

export interface RoadResult {
  readonly geometry: LineGeometry;
}

interface RoadApproach {
  /** Положение входа в канонической ориентации дороги, идущей с севера. */
  readonly entrance: Point;
  readonly inset: number;
}

// ============================================
// 🛠️ ХЕЛПЕРЫ
// ============================================
const line = (to: Point): PathSegment => ({ type: 'line', to });
const bezier = (
  cp1: Point, cp2: Point, to: Point
): PathSegment => ({ type: 'bezier', cp1, cp2, to });

function rotatePath(
  start: Point,
  path: readonly PathSegment[],
  k: number,
  lineWidth: number
): LineGeometry {
  const rp = (p: Point): Point => rotatePoint(p, k);
  return {
    kind: 'line',
    lineWidth,
    start: rp(start),
    path: path.map((seg): PathSegment => {
      switch (seg.type) {
        case 'line':
          return { type: 'line', to: rp(seg.to) };
        case 'quadratic':
          return { type: 'quadratic', cp: rp(seg.cp), to: rp(seg.to) };
        case 'bezier':
          return { type: 'bezier', cp1: rp(seg.cp1), cp2: rp(seg.cp2), to: rp(seg.to) };
        default:
          return seg;
      }
    }),
  };
}

// ============================================
// 🏗️ ПОСТРОЕНИЕ ФОРМЫ
// ============================================
function build(
  road: TileFeature,
  ctx: TileContext,
  arcDepth: ReadonlyMap<Side, number>,
  P: RoadShapeParams,
  fallbackArcDepth: number,
  approach?: RoadApproach
): LineGeometry | null {
  const width = P.width;
  const endOverlap = P.endOverlap;
  const sides = centerSides(road);

  if (sides.length === 2) {
    const [s0, s1] = sides;

    if (mod4(s1 - s0) === 2) {
      // Прямая: с севера на юг
      const k = s0 === 0 ? 0 : 1;
      const start: Point = [0, -HALF];
      return rotatePath(start, [line([0, HALF])], k, width);
    }

    // Поворот между соседними сторонами
    const a = sides.find(s => sides.includes(mod4(s + 1))) ?? s0;
    const k = mod4(a - 1);
    // Поворот из (0, HALF) в (HALF, 0): прямые хвосты длиной HALF − R у обоих краёв
    // и дуга от (0, R) до (R, 0). Вынос контрольных точек = R·натяжение
    // (≈0.55 даёт круг). При R = 25 и натяжении 0.6 форма как у прежних констант.
    const R = P.cornerRadius;
    const ctrl = R * P.cornerTension;

    const path: PathSegment[] = [
      line([0, R]),
      bezier([0, R - ctrl], [R - ctrl, 0], [R, 0]),
      line([HALF, 0]),
    ];
    return rotatePath([0, HALF], path, k, width);
  }

  if (sides.length === 1) {
    // Тупик
    const side = sides[0];
    let reach = HALF;

    if (approach) {
      const [x, z] = approach.entrance;
      const depth = HALF + z;
      // Две равные круговые дуги с общей касательной дают радиус
      // (travel² + x²) / (4|x|). Под широкий подход оставляем достаточно
      // продольного места, сокращая прямую у порта до начала поворота.
      const requiredDepth = Math.sqrt(Math.max(0, 2 * Math.abs(x) * width - x * x));
      const straight = -HALF + Math.min(depth / 4, Math.max(0, depth - requiredDepth) / 2);
      const travel = z - straight;
      const angle = 2 * Math.atan2(x, travel);
      const middle: Point = [x / 2, straight + travel / 2];
      // Кубические ручки аппроксимируют круговые дуги и сохраняют точные
      // направления в порте, между дугами и под порогом.
      const handle = Math.hypot(x, travel) / (6 * Math.cos(angle / 4) ** 2);
      const dx = handle * Math.sin(angle);
      const dz = handle * Math.cos(angle);
      return rotatePath([0, -HALF], [
        line([0, straight]),
        bezier([0, straight + handle], [middle[0] - dx, middle[1] - dz], middle),
        bezier([middle[0] + dx, middle[1] + dz], [x, z - handle], [x, z]),
        line([x, z + approach.inset]),
      ], side, width);
    }
    if (ctx.cityArcSides.has(side)) {
      reach = (arcDepth.get(side) ?? fallbackArcDepth) + endOverlap;
    }

    return rotatePath([0, -HALF], [line([0, -HALF + reach])], side, width);
  }

  return null;
}

// ============================================
// 📤 PUBLIC API
// ============================================
/**
 * Генерирует осевую линию дороги по портам.
 * Чистая форма без рандомизации.
 */
export function generateRoad(
  road: TileFeature,
  ctx: TileContext,
  arcDepth: ReadonlyMap<Side, number>,
  params: RoadShapeParams = DEFAULT_SHAPE_PARAMS.road,
  /** Глубина выреза города под дорогу, если города на этой стороне нет в arcDepth (запасное значение) */
  fallbackArcDepth: number = DEFAULT_SHAPE_PARAMS.city.roadArcDepth,
  approach?: RoadApproach
): RoadResult | null {
  const geometry = build(road, ctx, arcDepth, params, fallbackArcDepth, approach);
  if (!geometry) return null;
  return { geometry };
}
