// 🏰 ГЕНЕРАЦИЯ ГОРОДА ПО ПОРТАМ (ЧИСТЫЕ ФОРМЫ)
// Генератор строит эталонные формы БЕЗ рандомизации.
// Органическая неровность добавляется пост-процессором
// шума Перлина после равномерной тесселяции. Соседние шапки делят угол
// тайла и строятся в неперекрывающихся секторах этого угла.
//
//   4 стороны            → квадрат на весь тайл
//   3 стороны            → квадрат с дугой-вырезом
//   2 противоположные    → «песочные часы»
//   2 соседние           → диагональная граница
//   1 сторона            → «шапка»
import type {
  AreaGeometry,
  OutlineSegment,
  Point,
} from '@fiefdom/shared/geometry/types';
import type { TileFeature } from '@fiefdom/shared/game/types';
import {
  ALL_SIDES,
  HALF,
  centerSides,
  mod4,
  rotatePoint,
  type Side,
  type TileContext,
} from '../generators/sides';

export interface CityResult {
  readonly geometry: AreaGeometry;
  /** Глубина дуг для дорог (side → глубина) */
  readonly arcDepth: ReadonlyMap<Side, number>;
}

// 🛠️ ХЕЛПЕРЫ
const line = (to: Point): OutlineSegment => ({ type: 'line', to });
const quad = (cp: Point, to: Point): OutlineSegment => ({ type: 'quadratic', cp, to });
const CLOSE: OutlineSegment = { type: 'close' };

function rotateOutline(
  start: Point,
  outline: readonly OutlineSegment[],
  k: number
): AreaGeometry {
  const rp = (p: Point): Point => rotatePoint(p, k);
  return {
    kind: 'area',
    start: rp(start),
    outline: outline.map((seg): OutlineSegment => {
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

// 🏗️ ПОСТРОЕНИЕ ФОРМЫ
export function generateCity(city: TileFeature, ctx: TileContext): CityResult | null {
  const sides = centerSides(city);
  const depth = city.depth;
  if (depth === undefined) return null;
  const arcDepth = new Map<Side, number>();

  let start: Point;
  let outline: OutlineSegment[];
  let k: number;

  switch (sides.length) {
    case 4: {
      start = [-HALF, -HALF];
      outline = [
        line([-HALF, HALF]),
        line([HALF, HALF]),
        line([HALF, -HALF]),
        CLOSE,
      ];
      k = 0;
      break;
    }

    case 3: {
      const missing = ALL_SIDES.find(s => !sides.includes(s)) as Side;
      const withRoad = ctx.deadEndRoadSides.has(missing);
      const cut = -depth;

      start = [-HALF, -HALF];
      outline = [
        line([-HALF, HALF]),
        quad([0, HALF - 2 * cut], [HALF, HALF]),
        line([HALF, -HALF]),
        CLOSE,
      ];
      k = mod4(missing - 2);
      if (withRoad) arcDepth.set(missing, cut);
      break;
    }

    case 2: {
      const [s0, s1] = sides;

      if (mod4(s1 - s0) === 2) {
        // Противоположные стороны → «песочные часы»
        k = s0 === 0 ? 1 : 0;
        const mN = mod4(k);
        const mS = mod4(2 + k);
        const roadN = ctx.deadEndRoadSides.has(mN);
        const roadS = ctx.deadEndRoadSides.has(mS);
        const cut = -depth;

        start = [-HALF, -HALF];
        outline = [
          quad([0, -HALF + 2 * cut], [HALF, -HALF]),
          line([HALF, HALF]),
          quad([0, HALF - 2 * cut], [-HALF, HALF]),
          CLOSE,
        ];
        if (roadN) arcDepth.set(mN, cut);
        if (roadS) arcDepth.set(mS, cut);
      } else {
        // Соседние стороны → диагональ
        const a = (ALL_SIDES.find(
          s => sides.includes(s) && sides.includes(mod4(s + 1))
        ) ?? 0) as Side;

        // В середине квадратичной дуги отклонение равно половине
        // смещения контрольной точки, отложенного по внешней нормали.
        const m = depth * Math.SQRT2;

        start = [-HALF, -HALF];
        outline = [
          quad([-m, m], [HALF, HALF]),
          line([HALF, -HALF]),
          CLOSE,
        ];
        k = a;
      }
      break;
    }

    case 1: {
      k = sides[0];
      start = [HALF, -HALF];
      const next = ctx.cityCapSides.has(mod4(k + 1));
      const prev = ctx.cityCapSides.has(mod4(k - 1));
      const shift = Math.max(0, 2 * depth - HALF + 0.1);
      if (next && prev && shift > 0) {
        const summit = -HALF + depth;
        // Диагонали от общих углов задают две полуплоскости.
        // Все контрольные точки лежат внутри, поэтому лежит и вся
        // кривая. У вершины две горизонтальные касательные.
        outline = [
          quad([-summit - 0.1, summit], [0, summit]),
          quad([summit + 0.1, summit], [-HALF, -HALF]),
          CLOSE,
        ];
      } else {
        // Сдвиг вдоль стороны сохраняет максимальную глубину шапки.
        // У общего угла наклон должен быть меньше наклона биссектрисы.
        outline = [quad([(Number(prev) - Number(next)) * shift, -HALF + 2 * depth], [-HALF, -HALF]), CLOSE];
      }
      break;
    }

    default:
      return null;
  }

  return { geometry: rotateOutline(start, outline, k), arcDepth };
}
