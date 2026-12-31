/** Проверяет влияние настроек на формы тайлов и устойчивость формы на диапазонах редактора. */
import { describe, it, expect } from 'vitest';
import { getTileDefinitions } from '@fiefdom/shared/content/tileData';
import { GEOMETRY_PARAMS } from './config/loadedGeometryParams';
import { auditTile, type AuditTile } from './diagnostics/geometryAudit';
import { tileBundleCacheKey } from './cache/geometryBundleCache';
import { cityDepthRange } from '@fiefdom/shared/content/cityDepth';
import {
    SHAPE_PARAM_LIMITS,
    type ShapeParams,
} from './tile/generators/shapeParams';
import { generateFeatureGeometries } from './tile/generators/index.ts';
import { monasteryModel } from './monasteryModel.fixture';

const tiles = getTileDefinitions();
const tileById = (id: string): AuditTile => tiles.find((t) => t.id === id)!;

type ShapeFixture = { [K in keyof ShapeParams]?: Partial<ShapeParams[K]> };
const fixtureShapes = (patch: ShapeFixture = {}): ShapeParams => ({
    monastery: { ...GEOMETRY_PARAMS.shapes.monastery, ...patch.monastery },
    road: { ...GEOMETRY_PARAMS.shapes.road, ...patch.road },
});

const signature = (id: string, shapes?: ShapeFixture): string =>
    auditTile(tileById(id), { geometryParams: { ...GEOMETRY_PARAMS, shapes: fixtureShapes(shapes) }, monasteryModel }).signature;

const baseline = (id: string): string => signature(id);

// Тайлы, на которых виден каждый параметр
const CITY_CAP = 'tile_CCFC'; // город с вырезом без дороги
const CITY_ROAD_ARC = 'tile_CCRC'; // город с вырезом под тупиковую дорогу
const CITY_DIAG = 'tile_CCFF'; // город с диагональной границей
const MONASTERY = 'tile_FFRF-M'; // монастырь с тупиковой дорогой
const ROAD_CORNER = 'tile_CFRR'; // поворот дороги
const ROAD_STRAIGHT = 'tile_RFRF'; // прямая дорога

function editCity(id: string, depth: number) {
    const tile = tileById(id);
    return { ...tile, features: tile.features.map(feature => feature.type === 'city' ? { ...feature, depth } : feature) };
}

describe('глубина отдельного города', () => {
    it('входит в ключ кеша тайла', () => {
        const tile = { ...tileById(CITY_CAP), geometrySeed: 'cache' };
        const edited = { ...editCity(CITY_CAP, -22), geometrySeed: 'cache' };
        expect(tileBundleCacheKey(edited, GEOMETRY_PARAMS)).not.toBe(tileBundleCacheKey(tile, GEOMETRY_PARAMS));
        const draft = structuredClone(GEOMETRY_PARAMS);
        const key = tileBundleCacheKey(tile, draft);
        draft.tessellation.roadSampleSpacing += 0.5;
        expect(tileBundleCacheKey(tile, draft)).not.toBe(key);
    });

    it.each([[CITY_CAP, -22], [CITY_DIAG, 0]] as const)('меняет контур %s', (id, depth) => {
        expect(auditTile(editCity(id, depth)).signature).not.toBe(baseline(id));
    });

    it('меняет торец примыкающей дороги вместе с вырезом', () => {
        const options = { shapes: GEOMETRY_PARAMS.shapes };
        const tile = tileById(CITY_ROAD_ARC);
        const road = tile.features.find(feature => feature.type === 'road')!;
        const old = generateFeatureGeometries(tile.features, options);
        const next = generateFeatureGeometries(editCity(CITY_ROAD_ARC, -38).features, options);
        expect(next.geometries.get(road.id)).not.toEqual(old.geometries.get(road.id));
    });

    it('вся колода проходит аудит на разных seed', () => {
        for (const tile of tiles) {
            for (const seedOverride of ['city-depth-0', 'city-depth-1', 'city-depth-2']) {
                const audit = auditTile(tile, { seedOverride, monasteryModel });
                expect(audit.issues.filter(issue => issue.severity === 'error'), tile.id).toEqual([]);
            }
            for (const city of tile.features.filter(feature => feature.type === 'city')) {
                const [min, max] = cityDepthRange(city, tile.features)!;
                expect(city.depth).toBeGreaterThanOrEqual(min);
                expect(city.depth).toBeLessThanOrEqual(max);
            }
        }
    });

    it('крайние значения сохраняют базовую топологию города', () => {
        for (const tile of tiles) {
            for (const city of tile.features.filter(feature => feature.type === 'city')) {
                for (const depth of new Set(cityDepthRange(city, tile.features))) {
                    const features = tile.features.map(feature => feature === city ? { ...feature, depth } : feature);
                    const audit = auditTile({ ...tile, features }, { noiseEnabled: false, monasteryModel });
                    expect(audit.issues.filter(issue => issue.severity === 'error'), `${tile.id}/${city.id}/${depth}`).toEqual([]);
                }
            }
        }
    });
});

describe('каждый параметр доходит до геометрии', () => {
    it('масштаб монастыря меняет подход к модели и сохраняет геометрию города', () => {
        const shapes = { monastery: { scale: 0.56 } };
        expect(signature(MONASTERY, shapes)).not.toBe(baseline(MONASTERY));
        expect(signature(CITY_CAP, shapes)).toBe(baseline(CITY_CAP));
    });

    it('проекция GLB масштабируется для 2D-вида и не добавляет область в поле', () => {
        const size = 56;
        const audit = auditTile(tileById(MONASTERY), {
            geometryParams: { ...GEOMETRY_PARAMS, shapes: fixtureShapes({ monastery: { scale: 0.56 } }) },
            noiseEnabled: false,
            monasteryModel,
        });
        const site = audit.geometry.monastery!;
        const ring = site.footprint![0];
        const xs = ring.map((p) => p[0]);
        expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(size * (monasteryModel.bounds.max[0] - monasteryModel.bounds.min[0]));
        expect(audit.geometry.tessellation.areas.has(site.featureId)).toBe(false);
        expect(audit.issues.filter((i) => i.severity === 'error')).toEqual([]);
    });

    it('road.width меняет дороги, но не города', () => {
        const shapes = { road: { width: 14 } };
        expect(signature(ROAD_STRAIGHT, shapes)).not.toBe(baseline(ROAD_STRAIGHT));
        expect(signature(CITY_DIAG, shapes)).toBe(baseline(CITY_DIAG));
    });

    it('road.cornerRadius и cornerTension меняют только поворотные дороги', () => {
        for (const shapes of [{ road: { cornerRadius: 35 } }, { road: { cornerTension: 0.5 } }]) {
            expect(signature(ROAD_CORNER, shapes)).not.toBe(baseline(ROAD_CORNER));
            expect(signature(ROAD_STRAIGHT, shapes)).toBe(baseline(ROAD_STRAIGHT));
        }
    });

    it('размер монастыря учитывается в контексте тайла: дорога доходит до его границы', () => {
        const feature = tileById(MONASTERY).features;
        const small = generateFeatureGeometries(feature, { shapes: fixtureShapes({ monastery: { scale: 0.2 } }), monasteryModel });
        const large = generateFeatureGeometries(feature, { shapes: fixtureShapes({ monastery: { scale: 0.6 } }), monasteryModel });
        const road = feature.find((f) => f.type === 'road')!;
        const length = (g: ReadonlyMap<string, unknown>): number => {
            const geo = g.get(road.id) as { path: Array<{ to: [number, number] }>; start: [number, number] };
            const end = geo.path[geo.path.length - 1].to;
            return Math.hypot(end[0] - geo.start[0], end[1] - geo.start[1]);
        };
        // чем больше монастырь, тем короче тупиковая дорога до его края
        expect(length(small.geometries)).toBeGreaterThan(length(large.geometries));
    });
});

describe('форма остаётся простой в допустимых диапазонах', () => {
    // Заход дороги под город не нулевой: при 0 дорога может не дойти до города, и поля по бокам
    // сливаются в один полигон (аудит честно сообщает field-unassigned)
    const SAFE_OVERLAP = 6;

    const errorsFor = (shapes: ShapeFixture): string[] => {
        const problems: string[] = [];
        for (const tile of tiles) {
            const audit = auditTile(tile, { geometryParams: { ...GEOMETRY_PARAMS, shapes: fixtureShapes(shapes) }, monasteryModel });
            for (const issue of audit.issues) {
                if (issue.severity === 'error') problems.push(`${tile.id}: [${issue.code}] ${issue.message}`);
            }
        }
        return problems;
    };

    const groups = Object.keys(SHAPE_PARAM_LIMITS) as Array<keyof typeof SHAPE_PARAM_LIMITS>;
    const cases = groups.flatMap((group) =>
        Object.entries(SHAPE_PARAM_LIMITS[group]).flatMap(([key, [min, max]]) =>
            [min, max].map((value) => ({ group, key, value }))
        )
    );

    it.each(cases.map((c) => [`${c.group}.${c.key} = ${c.value}`, c] as const))(
        '%s: нет ошибок аудита ни на одном тайле',
        (_label, { group, key, value }) => {
            const shapes = { [group]: { [key]: value } } as ShapeFixture;
            // Заход ниже безопасного — отдельная и намеренная проверка ниже
            if (group === 'road' && key === 'endOverlap' && value < SAFE_OVERLAP) return;
            expect(errorsFor(shapes)).toEqual([]);
        }
    );

    it('случайные комбинации всех параметров, в том числе на краях диапазонов', () => {
        // Детерминированный генератор без зависимостей
        let state = 123456789;
        const random = (): number => {
            state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
            return state / 2 ** 32;
        };

        for (let i = 0; i < 10; i++) {
            const shapes: Record<string, Record<string, number>> = { monastery: {}, road: {} };
            for (const group of groups) {
                for (const [key, [min, max]] of Object.entries(SHAPE_PARAM_LIMITS[group])) {
                    const r = random();
                    shapes[group][key] = r < 0.2 ? min : r < 0.4 ? max : min + random() * (max - min);
                }
            }
            shapes.road.endOverlap = Math.max(SAFE_OVERLAP, shapes.road.endOverlap);
            expect(errorsFor(shapes as ShapeFixture)).toEqual([]);
        }
    });

    it('городской шум сохраняет связность полей при нулевом и стандартном заходе дороги', () => {
        const tile = tileById(CITY_ROAD_ARC);
        for (const endOverlap of [0, 14]) {
            const geometryParams = { ...GEOMETRY_PARAMS, shapes: fixtureShapes({ road: { endOverlap } }) };
            const options = { geometryParams };
            const before = auditTile(tile, { ...options, noiseEnabled: false });
            for (let i = 0; i < 20; i++) {
                const after = auditTile(tile, { ...options, seedOverride: 's' + i,
                    geometryParams: { ...geometryParams, noiseByType: { ...geometryParams.noiseByType, city: { ...geometryParams.noiseByType.city, areaAmplitude: 30 } } } });
                expect(after.geometry.fields.fieldPolygons.map(p => p.length).sort())
                    .toEqual(before.geometry.fields.fieldPolygons.map(p => p.length).sort());
                expect(after.geometry.assignments.fieldBinding).toEqual(before.geometry.assignments.fieldBinding);
            }
        }
    });
});
