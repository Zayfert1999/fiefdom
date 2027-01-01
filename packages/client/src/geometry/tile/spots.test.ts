// 🧪 ТЕСТЫ СПОТОВ МИПЛА И ЩИТА И ПРИВЯЗКИ ПОЛЕЙ ПО ПОРТАМ
// Часть 1 — чистая математика на простых фигурах, где ответ известен.
// Часть 2 — все тайлы: у каждой фичи есть спот внутри неё, он переживает
//           шум, не зависит от прежних ручных spots, а поля находят
//           свои полигоны по портам.
import { describe, it, expect } from 'vitest';
import { getTileDefinitions } from '@fiefdom/shared/content/tileData';
import type { Polygon } from '@fiefdom/shared/geometry/types';
import { GEOMETRY_PARAMS } from '../config/loadedGeometryParams';
import { auditTile, type AuditTile, type TileAudit } from '../diagnostics/geometryAudit';
import { monasteryModel } from '../monasteryModel.fixture';
import {
    maximizeDistance,
    poleOfInaccessibility,
    signedDistanceToPolygon,
} from './spots';
import { getPortPoint } from './generators/sides';

const rect = (x0: number, y0: number, x1: number, y1: number): Polygon => [
    [[x0, y0], [x1, y0], [x1, y1], [x0, y1]],
];

// 📐 ЧИСТАЯ МАТЕМАТИКА
describe('расстояние до полигона', () => {
    const square = rect(0, 0, 10, 10);

    it('внутри положительное, снаружи отрицательное, на границе ноль', () => {
        expect(signedDistanceToPolygon(5, 5, square)).toBe(5);
        expect(signedDistanceToPolygon(-3, 5, square)).toBe(-3);
        expect(signedDistanceToPolygon(0, 5, square)).toBe(0);
    });

    it('точка внутри дырки считается снаружи', () => {
        const ring: Polygon = [
            [[0, 0], [20, 0], [20, 20], [0, 20]],
            [[8, 8], [12, 8], [12, 12], [8, 12]],
        ];
        expect(signedDistanceToPolygon(10, 10, ring)).toBe(-2);
        expect(signedDistanceToPolygon(4, 10, ring)).toBe(4);
    });
});

describe('полюс недоступности', () => {
    it('квадрат: центр, расстояние равно половине стороны', () => {
        const pole = poleOfInaccessibility(rect(-50, -50, 50, 50), 0.01)!;
        expect(Math.abs(pole.point[0])).toBeLessThan(0.5);
        expect(Math.abs(pole.point[1])).toBeLessThan(0.5);
        expect(Math.abs(pole.distance - 50)).toBeLessThan(0.5);
    });

    it('Г-образная фигура: полюс в широкой части, а не в центроиде и не в углу', () => {
        // Толстая ножка 20×60 и тонкая полка 60×10 сверху
        const shape: Polygon = [[[0, 0], [60, 0], [60, 10], [20, 10], [20, 60], [0, 60]]];
        const pole = poleOfInaccessibility(shape, 0.01)!;
        expect(Math.abs(pole.distance - 10)).toBeLessThan(0.3); // вписанный круг радиуса 10
        expect(pole.point[0]).toBeGreaterThan(9.7);
        expect(pole.point[0]).toBeLessThan(10.3);
        expect(signedDistanceToPolygon(pole.point[0], pole.point[1], shape)).toBeGreaterThan(9.7);
    });

    it('квадрат с дыркой: полюс в диагональном углу кольца', () => {
        const ring: Polygon = [
            [[-50, -50], [50, -50], [50, 50], [-50, 50]],
            [[-20, -20], [20, -20], [20, 20], [-20, 20]],
        ];
        const pole = poleOfInaccessibility(ring, 0.01)!;
        // В углу кольца точка ближе всего к стенам и к вершине дырки (а не к её ребру):
        // расстояние 50 − 30/(1+√2)·… = 17.57, это больше «средней линии» 15 вдоль сторон
        expect(Math.abs(pole.distance - 17.57)).toBeLessThan(0.1);
        expect(Math.abs(Math.abs(pole.point[0]) - 32.43)).toBeLessThan(0.3);
        expect(Math.abs(Math.abs(pole.point[1]) - 32.43)).toBeLessThan(0.3);
    });

    it('центровка: в длинной полосе полюс смещается к центроиду, а не остаётся где попало', () => {
        const strip = rect(-50, -10, 50, 10);
        const pole = poleOfInaccessibility(strip, 0.01, 0.05)!;
        expect(Math.abs(pole.point[0])).toBeLessThan(3);
        expect(Math.abs(pole.distance - 10)).toBeLessThan(0.3);
    });

    it('притяжение к центру не заставляет жертвовать расстоянием на узкой фигуре', () => {
        // Узкая вытянутая «подкова»: центроид лежит вне фигуры — расстояние должно победить
        const horseshoe: Polygon = [[[0, 0], [60, 0], [60, 60], [50, 60], [50, 10], [10, 10], [10, 60], [0, 60]]];
        const pole = poleOfInaccessibility(horseshoe, 0.01, 0.05)!;
        expect(pole.distance).toBeGreaterThan(4.5); // ширина полос 10
    });

    it('вырожденный ввод не роняет расчёт', () => {
        expect(poleOfInaccessibility([[[0, 0], [1, 1]]])).toBeNull();
        expect(poleOfInaccessibility([])).toBeNull();
    });
});

describe('maximizeDistance', () => {
    it('находит максимум произвольной 1-липшицевой функции', () => {
        // Расстояние до точки (7, −3) со знаком минус: максимум в самой точке
        const result = maximizeDistance(
            (x, y) => -Math.hypot(x - 7, y + 3),
            { minX: -50, minY: -50, maxX: 50, maxY: 50 },
            0.01
        );
        expect(Math.abs(result.point[0] - 7)).toBeLessThan(0.1);
        expect(Math.abs(result.point[1] + 3)).toBeLessThan(0.1);
    });
});

// 🔗 ПОРТЫ
describe('координаты портов', () => {
    it('центральные порты лежат на серединах сторон, угловые — в третях', () => {
        expect(getPortPoint(1)).toEqual([0, -50]);
        expect(getPortPoint(4)).toEqual([50, 0]);
        expect(getPortPoint(7)).toEqual([0, 50]);
        expect(getPortPoint(10)).toEqual([-50, 0]);
        // порты идут по часовой стрелке: N слева направо, E сверху вниз, S справа налево, W снизу вверх
        expect(getPortPoint(0)[0]).toBeLessThan(0);
        expect(getPortPoint(3)[1]).toBeLessThan(0);
        expect(getPortPoint(6)[0]).toBeGreaterThan(0);
        expect(getPortPoint(9)[1]).toBeGreaterThan(0);
    });
});

// 🧱 ВСЕ ТАЙЛЫ
const tiles = getTileDefinitions();
const GENERATED = { geometryParams: GEOMETRY_PARAMS, monasteryModel } as const;

const audits = new Map<string, TileAudit>(tiles.map((t) => [t.id, auditTile(t, GENERATED)]));

const SPOT_TYPES = new Set(['city', 'road', 'monastery', 'field']);
const ids = tiles.map((t) => t.id);

describe('споты на тайлах', () => {
    it('учитывает круг щита в поиске, даже когда исходный спот уже вне круга', () => {
        const id = 'tile_CCCC-S';
        const tile = tiles.find(tile => tile.id === id)!;
        const original = auditTile(tile, {
            ...GENERATED,
            geometryParams: { ...GEOMETRY_PARAMS, spots: { ...GEOMETRY_PARAMS.spots, shieldClearance: 0 } },
        });
        const shield = tile.features.find(feature => feature.id === 'city_nesw')!.shieldSpot!;
        const before = original.spots.get('city_nesw')!.meeple;
        const after = audits.get(id)!.spots.get('city_nesw')!.meeple;
        const distanceToShield = ([x, y]: typeof before) => Math.hypot(x - shield.x, y - shield.y);

        expect(distanceToShield(before)).toBeGreaterThan(GEOMETRY_PARAMS.spots.shieldClearance);
        expect(distanceToShield(after)).toBeGreaterThan(distanceToShield(before));
    });

    it('городские споты на штатных тайлах находятся вне радиуса своих щитов', () => {
        for (const [id, audit] of audits) {
            for (const feature of audit.features) {
                if (feature.type !== 'city' || !feature.shieldSpot) continue;
                const [x, y] = audit.spots.get(feature.id)!.meeple;
                const distance = Math.hypot(x - feature.shieldSpot.x, y - feature.shieldSpot.y);
                expect(distance, `${id}/${feature.id}`).toBeGreaterThanOrEqual(GEOMETRY_PARAMS.spots.shieldClearance);
            }
        }
    });

    it.each(ids)('%s: у каждой фичи есть спот с положительным запасом', (id) => {
        const audit = audits.get(id)!;
        const problems: string[] = [];
        for (const feature of audit.features) {
            if (!SPOT_TYPES.has(feature.type)) continue;
            const spot = audit.spots.get(feature.id);
            if (!spot) problems.push(`${feature.id}: нет спота`);
            else if (spot.clearance <= 0) problems.push(`${feature.id}: запас ${spot.clearance.toFixed(2)}`);
        }
        expect(problems).toEqual([]);
    });

    it.each(ids)('%s: спот лежит внутри своей фичи (город, монастырь, поле)', (id) => {
        const audit = audits.get(id)!;
        const { tessellation, assignments } = audit.geometry;
        for (const feature of audit.features) {
            const spot = audit.spots.get(feature.id);
            if (!spot) continue;
            const polygons =
                feature.type === 'field'
                    ? assignments.fieldGeometries.get(feature.id)
                    : feature.type === 'city'
                        ? tessellation.areas.get(feature.id)
                        : undefined;
            if (!polygons) continue;
            const inside = polygons.some((p) => signedDistanceToPolygon(spot.meeple[0], spot.meeple[1], p) > 0);
            expect(inside).toBe(true);
        }
    });

    it('споты переживают сильный шум', () => {
        for (const tile of tiles) {
            const audit = auditTile(tile, {
                ...GENERATED,
                geometryParams: {
                    ...GEOMETRY_PARAMS,
                    noiseByType: {
                        ...GEOMETRY_PARAMS.noiseByType,
                        city: { ...GEOMETRY_PARAMS.noiseByType.city, areaAmplitude: 8 },
                        road: { ...GEOMETRY_PARAMS.noiseByType.road, noiseAmplitude: 8 },
                    },
                },
            });
            for (const [featureId, spot] of audit.spots) {
                expect(spot.clearance).toBeGreaterThan(0);
                expect(featureId.length).toBeGreaterThan(0);
            }
        }
    });

    it('детерминированы', () => {
        const again = auditTile(tiles[0], GENERATED);
        const first = audits.get(tiles[0].id)!;
        expect([...again.spots]).toEqual([...first.spots]);
    });

    it('меньший порог запаса не создаёт предупреждений, больший ловит узкие фичи', () => {
        const tile = tiles.find((t) => t.id === 'tile_CRRR')!;
        const roomy = auditTile(tile, { ...GENERATED, geometryParams: { ...GEOMETRY_PARAMS, spots: { ...GEOMETRY_PARAMS.spots, meepleRadius: 4 } } });
        const cramped = auditTile(tile, { ...GENERATED, geometryParams: { ...GEOMETRY_PARAMS, spots: { ...GEOMETRY_PARAMS.spots, meepleRadius: 14 } } });
        expect(roomy.issues.some((i) => i.code === 'spot-tight')).toBe(false);
        // у дорог запас около половины ширины, ниже порога 14
        expect(cramped.issues.some((i) => i.code === 'spot-tight')).toBe(true);
    });
});

// 🌾 ПРИВЯЗКА ПОЛЕЙ ПО ПОРТАМ
describe('привязка полей по портам', () => {
    /** Тайл без единого ручного спота: у полей он уведён далеко за пределы тайла */
    const withoutSpots = (tile: AuditTile): AuditTile => ({
        ...tile,
        features: tile.features.map((f) => (f.type === 'field' ? { ...f, meepleSpot: { x: 9999, y: 9999 } } : f)),
    });

    it.each(ids)('%s: поля находят полигоны по портам, не обращаясь к meepleSpot', (id) => {
        const tile = tiles.find((t) => t.id === id)!;
        const stripped = auditTile(withoutSpots(tile), GENERATED);

        const methods = stripped.geometry.assignments.fieldBinding ?? new Map();
        for (const feature of tile.features.filter((f) => f.type === 'field')) {
            expect(methods.get(feature.id)).toBe('ports');
        }
        expect(stripped.issues.filter((i) => i.code === 'field-binding-fallback')).toEqual([]);
    });

    it.each(ids)('%s: результат тот же, что при привязке по прежним ручным спотам', (id) => {
        const tile = tiles.find((t) => t.id === id)!;
        const byPorts = auditTile(withoutSpots(tile), GENERATED).geometry.assignments.fieldGeometries;
        const byManual = audits.get(id)!.geometry.assignments.fieldGeometries;

        for (const feature of tile.features.filter((f) => f.type === 'field')) {
            expect(JSON.stringify(byPorts.get(feature.id))).toBe(JSON.stringify(byManual.get(feature.id)));
        }
    });

});
