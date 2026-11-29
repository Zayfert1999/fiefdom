// packages/client/src/core/geometry/geometryParams.test.ts
// ============================================
// 🧪 ТЕСТЫ ПАРАМЕТРОВ ГЕОМЕТРИИ
// ============================================
// Проверяют сам файл geometryParams.json (чтобы после правок из песочницы он
// не ломался) и то, что параметры «по типу фичи» и «по тайлу» реально доходят
// до геометрии, а кэш бандлов не путает тайлы и не сбрасывается зря.
// ============================================
import { describe, it, expect } from 'vitest';
import baseData from '@fiefdom/shared/data/base.json';
import rawParams from './geometryParams.json';
import { GEOMETRY_PARAMS, GEOMETRY_PARAMS_WARNINGS } from './loadedGeometryParams';
import {
    DEFAULT_GEOMETRY_PARAMS,
    cloneGeometryParams,
    hashGeometryParams,
    parseGeometryParams,
    resolveGeometryParams,
    resolveTileParams,
    serializeGeometryParams,
    type GeometryParams,
} from './geometryParams';
import { auditTile, type AuditTile } from './geometryAudit';
import { clearTileBundleCache, getTileBundle, tileBundleCacheStats } from './geometryBundleCache';
import { mergeWallParams } from './wallParams';

const tiles = (baseData as unknown as { tiles: AuditTile[] }).tiles;
const tileById = (id: string): AuditTile => tiles.find((t) => t.id === id)!;

const signature = (id: string, params: GeometryParams): string =>
    auditTile(tileById(id), { geometryParams: params }).signature;

/** Копия закоммиченных параметров с правками (секции дополняются, а не заменяются) */
const withChanges = (changes: Parameters<typeof resolveGeometryParams>[0] = {}): GeometryParams =>
    resolveGeometryParams({
        shapes: {
            city: { ...GEOMETRY_PARAMS.shapes.city, ...changes.shapes?.city },
            monastery: { ...GEOMETRY_PARAMS.shapes.monastery, ...changes.shapes?.monastery },
            road: { ...GEOMETRY_PARAMS.shapes.road, ...changes.shapes?.road },
        },
        tessellation: { ...GEOMETRY_PARAMS.tessellation, ...changes.tessellation },
        noise: { ...GEOMETRY_PARAMS.noise, ...changes.noise },
        plaza: { ...GEOMETRY_PARAMS.plaza, ...changes.plaza },
        spots: { ...GEOMETRY_PARAMS.spots, ...changes.spots },
        mesh: {
            ...GEOMETRY_PARAMS.mesh,
            ...changes.mesh,
            heights: { ...GEOMETRY_PARAMS.mesh.heights, ...changes.mesh?.heights },
        },
        walls: mergeWallParams(GEOMETRY_PARAMS.walls, changes.walls ?? {}),
        noiseByType: changes.noiseByType ?? GEOMETRY_PARAMS.noiseByType,
        tiles: changes.tiles ?? GEOMETRY_PARAMS.tiles,
    });

// ============================================
// 📄 ФАЙЛ geometryParams.json
// ============================================
describe('geometryParams.json', () => {
    it('читается без замечаний', () => {
        expect(GEOMETRY_PARAMS_WARNINGS).toEqual([]);
    });

    it('записан в каноническом виде: все параметры на месте, порядок и формат как после сохранения из песочницы', () => {
        // Если тест упал (например, в код добавили новый параметр) — откройте песочницу
        // и нажмите «Сохранить»: файл дополнится и переформатируется сам
        const parsed = parseGeometryParams(rawParams).params;
        expect(JSON.stringify(rawParams, null, 2) + '\n').toBe(serializeGeometryParams(parsed));
    });

});

// ============================================
// 🔍 РАЗБОР
// ============================================
describe('parseGeometryParams', () => {
    it('пустой объект даёт значения по умолчанию', () => {
        expect(parseGeometryParams({ version: 1 }).params).toEqual(DEFAULT_GEOMETRY_PARAMS);
    });

    it('не-объект не роняет разбор', () => {
        const { params, warnings } = parseGeometryParams('мусор');
        expect(params).toEqual(DEFAULT_GEOMETRY_PARAMS);
        expect(warnings.length).toBeGreaterThan(0);
    });

    it('неизвестные ключи и неверные типы попадают в замечания и не ломают остальное', () => {
        const { params, warnings } = parseGeometryParams({
            version: 1,
            tessellation: { curveDensity: 'много', lolwut: 1, minRingPoints: 20 },
            bogus: {},
        });
        expect(warnings.some((w) => w.includes('tessellation.curveDensity'))).toBe(true);
        expect(warnings.some((w) => w.includes('tessellation.lolwut'))).toBe(true);
        expect(warnings.some((w) => w.includes('bogus'))).toBe(true);
        expect(params.tessellation.minRingPoints).toBe(20);
        expect(params.tessellation.curveDensity).toBe(DEFAULT_GEOMETRY_PARAMS.tessellation.curveDensity);
    });

    it('значения вне диапазона обрезаются и об этом сообщается', () => {
        const { params, warnings } = parseGeometryParams({
            version: 1,
            noise: { octaves: 99, edgeFadeCurve: 'зигзаг' },
            tessellation: { curveDensity: -5 },
        });
        expect(params.noise.octaves).toBe(8);
        expect(params.tessellation.curveDensity).toBeGreaterThan(0);
        expect(warnings.some((w) => w.includes('noise.octaves'))).toBe(true);
        expect(warnings.some((w) => w.includes('edgeFadeCurve'))).toBe(true);
        expect(params.noise.edgeFadeCurve).toBe(DEFAULT_GEOMETRY_PARAMS.noise.edgeFadeCurve);
    });

    it('читает старые пресеты и сохраняет только параметры геометрии', () => {
        const { params, warnings } = parseGeometryParams({
            version: 1,
            mesh: { colors: { road: '#0011ff' }, terrain: { amplitude: 16, heightTint: 0.9 } },
            walls: { colors: { tower: '#00aabb' }, tower: { height: 26 } },
            town: { colors: { roofA: '#eeff00' } },
        });
        expect(warnings).toEqual([]);
        expect(params.mesh.terrain.amplitude).toBe(16);
        expect(params.walls.tower.height).toBe(26);
        const saved = serializeGeometryParams(params);
        expect(saved).not.toContain('"colors"');
        expect(saved).not.toContain('"heightTint"');
    });

    it('секция walls: значения вне диапазона обрезаются с замечанием', () => {
        const { params, warnings } = parseGeometryParams({
            version: 1,
            walls: { wall: { height: 9999 }, unknownKey: 1 },
        });
        expect(warnings.some((w) => w.includes('walls.wall.height'))).toBe(true);
        expect(warnings.some((w) => w.includes('walls.unknownKey'))).toBe(true);
        expect(params.walls.wall.height).toBe(80);
    });

    it('секция spots: значения вне диапазона обрезаются, лишние ключи игнорируются', () => {
        const { params, warnings } = parseGeometryParams({
            version: 1,
            spots: { meepleRadius: -3, centerBias: 9, lolwut: 1 },
        });
        expect(params.spots.meepleRadius).toBeGreaterThan(0);
        expect(params.spots.centerBias).toBeLessThan(0.51);
        expect(warnings.some((w) => w.includes('spots.meepleRadius'))).toBe(true);
        expect(warnings.some((w) => w.includes('spots.lolwut'))).toBe(true);
    });

    it('shieldAnchor тайла: принимается допустимое значение, недопустимое отбрасывается с замечанием', () => {
        const ok = parseGeometryParams({ version: 1, tiles: { 'tile_CCCC-S': { shieldAnchor: 'NE' } } });
        expect(ok.warnings).toEqual([]);
        expect(ok.params.tiles['tile_CCCC-S'].shieldAnchor).toBe('NE');

        const bad = parseGeometryParams({ version: 1, tiles: { 'tile_CCCC-S': { shieldAnchor: 'центр' } } });
        expect(bad.warnings.some((w) => w.includes('shieldAnchor'))).toBe(true);
        expect(bad.params.tiles['tile_CCCC-S']).toBeUndefined();
    });

    it('другая версия формата даёт предупреждение', () => {
        expect(parseGeometryParams({ version: 2 }).warnings.some((w) => w.includes('version'))).toBe(true);
    });

    it('сериализация и разбор обратимы, в том числе для настроек по типу и по тайлу', () => {
        const params = resolveGeometryParams({
            shapes: { road: { width: 24 } },
            noise: { areaAmplitude: 3.5 },
            noiseByType: { monastery: { areaAmplitude: 1, areaFrequency: 0.09 } },
            mesh: { heights: { road: 3 } },
            tiles: { tile_CCFC: { seed: 'другой', shieldAnchor: 'SW', noise: { areaAmplitude: 6 } } },
        });
        const roundTrip = parseGeometryParams(JSON.parse(serializeGeometryParams(params)));
        expect(roundTrip.warnings).toEqual([]);
        expect(roundTrip.params).toEqual(params);
    });
});

// ============================================
// #️⃣ ХЭШ
// ============================================
describe('hashGeometryParams', () => {
    it('не зависит от порядка ключей во входном JSON', () => {
        const a = parseGeometryParams({ version: 1, plaza: { depth: 30, cornerRadius: 9 } }).params;
        const b = parseGeometryParams({ plaza: { cornerRadius: 9, depth: 30 }, version: 1 }).params;
        expect(hashGeometryParams(a)).toBe(hashGeometryParams(b));
    });

    it('меняется при правке любого параметра', () => {
        const base = hashGeometryParams(GEOMETRY_PARAMS);
        expect(hashGeometryParams(withChanges({ noise: { areaAmplitude: 3.1 } }))).not.toBe(base);
        expect(hashGeometryParams(withChanges({ plaza: { depth: 31 } }))).not.toBe(base);
        expect(hashGeometryParams(withChanges({ mesh: { baseHeight: 5 } }))).not.toBe(base);
        expect(hashGeometryParams(withChanges({ spots: { meepleRadius: 9 } }))).not.toBe(base);
    });

    it('стены меняют общий хэш, но не хэш тайла и не хэш геометрии без стен', () => {
        const base = withChanges();
        const taller = withChanges({ walls: { wall: { height: 30 } } });
        expect(hashGeometryParams(taller)).not.toBe(hashGeometryParams(base));
        expect(hashGeometryParams(taller, 'tile_CCFC')).toBe(hashGeometryParams(base, 'tile_CCFC'));
        expect(hashGeometryParams(taller, undefined, { includeWalls: false })).toBe(
            hashGeometryParams(base, undefined, { includeWalls: false })
        );
        // правка чего-то другого по-прежнему меняет хэш и без стен
        expect(hashGeometryParams(withChanges({ plaza: { depth: 31 } }), undefined, { includeWalls: false })).not.toBe(
            hashGeometryParams(base, undefined, { includeWalls: false })
        );
    });

    it('хэш тайла не зависит от настроек других тайлов', () => {
        const base = withChanges({ tiles: { tile_CCFC: { seed: 'a' } } });
        const otherEdited = withChanges({ tiles: { tile_CCFC: { seed: 'a' }, tile_CFCF: { seed: 'b' } } });
        const selfEdited = withChanges({ tiles: { tile_CCFC: { seed: 'z' } } });

        expect(hashGeometryParams(otherEdited, 'tile_CCFC')).toBe(hashGeometryParams(base, 'tile_CCFC'));
        expect(hashGeometryParams(selfEdited, 'tile_CCFC')).not.toBe(hashGeometryParams(base, 'tile_CCFC'));
        // общий хэш при этом меняется
        expect(hashGeometryParams(otherEdited)).not.toBe(hashGeometryParams(base));
    });
});

// ============================================
// 🎯 ПАРАМЕТРЫ ТАЙЛА
// ============================================
describe('resolveTileParams', () => {
    it('без настроек тайла возвращает общие', () => {
        const resolved = resolveTileParams(GEOMETRY_PARAMS, 'tile_CCFC');
        expect(resolved.seed).toBeUndefined();
        expect(resolved.noise).toEqual(GEOMETRY_PARAMS.noise);
    });

    it('привязка щита тайла доходит до resolveTileParams и меняет хэш именно этого тайла', () => {
        const base = withChanges({ tiles: {} });
        const pinned = withChanges({ tiles: { 'tile_CCCC-S': { shieldAnchor: 'SE' } } });
        expect(resolveTileParams(pinned, 'tile_CCCC-S').shieldAnchor).toBe('SE');
        expect(hashGeometryParams(pinned, 'tile_CCCC-S')).not.toBe(hashGeometryParams(base, 'tile_CCCC-S'));
        expect(hashGeometryParams(pinned, 'tile_CCFC')).toBe(hashGeometryParams(base, 'tile_CCFC'));
    });

    it('настройки тайла накладываются на общие', () => {
        const params = withChanges({ tiles: { tile_CCFC: { seed: 'pinned', noise: { areaAmplitude: 7 } } } });
        const resolved = resolveTileParams(params, 'tile_CCFC');
        expect(resolved.seed).toBe('pinned');
        expect(resolved.noise.areaAmplitude).toBe(7);
        expect(resolved.noise.lineAmplitude).toBe(params.noise.lineAmplitude);
    });
});

describe('параметры доходят до геометрии', () => {
    // CCFC — город с дугой (шум виден), FFFF-M — монастырь
    const CITY = 'tile_CCFC';
    const MONASTERY = 'tile_FFFF-M';

    it('seed тайла из tiles[id] равен явному seedOverride и отличается от seed по умолчанию', () => {
        const pinned = withChanges({ tiles: { tile_CCFC: { seed: 'my-seed' } } });
        const viaParams = signature(CITY, pinned);
        const viaOverride = auditTile(tileById(CITY), {
            geometryParams: GEOMETRY_PARAMS,
            seedOverride: 'my-seed',
        }).signature;

        expect(viaParams).toBe(viaOverride);
        expect(viaParams).not.toBe(signature(CITY, GEOMETRY_PARAMS));
    });

    it('настройки монастыря меняют только монастырь, не город', () => {
        const params = withChanges({ noiseByType: { monastery: { areaAmplitude: 9 } } });
        expect(signature(MONASTERY, params)).not.toBe(signature(MONASTERY, GEOMETRY_PARAMS));
        expect(signature(CITY, params)).toBe(signature(CITY, GEOMETRY_PARAMS));
    });

    it('настройки города меняют только город, не монастырь', () => {
        const params = withChanges({ noiseByType: { city: { areaAmplitude: 9 } } });
        expect(signature(CITY, params)).not.toBe(signature(CITY, GEOMETRY_PARAMS));
        expect(signature(MONASTERY, params)).toBe(signature(MONASTERY, GEOMETRY_PARAMS));
    });

    it('настройки дороги меняют дороги, но не города', () => {
        const params = withChanges({ noiseByType: { road: { lineAmplitude: 9 } } });
        expect(signature('tile_CRRC', params)).not.toBe(signature('tile_CRRC', GEOMETRY_PARAMS));
        expect(signature(CITY, params)).toBe(signature(CITY, GEOMETRY_PARAMS));
    });

    it('radius мипла из spots доходит до аудита: большой радиус даёт предупреждения о тесноте', () => {
        const roomy = auditTile(tileById('tile_CRRC'), {
            geometryParams: withChanges({ spots: { meepleRadius: 3 } }),
            });
        const cramped = auditTile(tileById('tile_CRRC'), {
            geometryParams: withChanges({ spots: { meepleRadius: 14 } }),
            });
        expect(roomy.issues.some((i) => i.code === 'spot-tight')).toBe(false);
        expect(cramped.issues.some((i) => i.code === 'spot-tight')).toBe(true);
    });

    it('заход дороги под город из shapes.road.endOverlap доходит до геометрии и ограничен диапазоном', () => {
        const deep = withChanges({ shapes: { road: { endOverlap: GEOMETRY_PARAMS.shapes.road.endOverlap + 6 } } });
        // у тайла с тупиковой дорогой, упирающейся в город, торец оказывается глубже
        expect(signature('tile_CCRC', deep)).not.toBe(signature('tile_CCRC', GEOMETRY_PARAMS));
        // а тайл без таких дорог не меняется
        expect(signature('tile_CCCC-S', deep)).toBe(signature('tile_CCCC-S', GEOMETRY_PARAMS));

        const { params, warnings } = parseGeometryParams({ version: 1, shapes: { road: { endOverlap: 99 } } });
        expect(params.shapes.road.endOverlap).toBe(30);
        expect(warnings.some((w) => w.includes('shapes.road.endOverlap'))).toBe(true);
    });

    it('ширина дороги из shapes.road.width доходит до геометрии', () => {
        // Берём значение, отличное от текущего в geometryParams.json: иначе подписи совпадут сами собой
        const current = GEOMETRY_PARAMS.shapes.road.width;
        const other = withChanges({ shapes: { road: { width: current > 14 ? current - 4 : current + 4 } } });
        expect(signature('tile_CRRC', other)).not.toBe(signature('tile_CRRC', GEOMETRY_PARAMS));
    });
});

// ============================================
// 🗄 КЭШ БАНДЛОВ
// ============================================
describe('кэш бандлов', () => {
    it('повторный запрос возвращает тот же объект, правка параметров тайла — новый', () => {
        clearTileBundleCache();
        const tile = tileById('tile_CCFC');

        const first = getTileBundle(tile, GEOMETRY_PARAMS);
        const second = getTileBundle(tile, cloneGeometryParams(GEOMETRY_PARAMS));
        expect(second).toBe(first);

        const edited = getTileBundle(tile, withChanges({ tiles: { tile_CCFC: { seed: 'x' } } }));
        expect(edited).not.toBe(first);

        const stats = tileBundleCacheStats();
        expect(stats.hits).toBe(1);
        expect(stats.misses).toBe(2);
    });

    it('правка seed другого тайла не сбрасывает кэш этого тайла', () => {
        clearTileBundleCache();
        const tile = tileById('tile_CCFC');
        const first = getTileBundle(tile, GEOMETRY_PARAMS);
        const afterOtherEdit = getTileBundle(tile, withChanges({ tiles: { tile_CFCF: { seed: 'other' } } }));
        expect(afterOtherEdit).toBe(first);
    });

    it('правка параметров стен не сбрасывает кэш бандлов тайлов', () => {
        clearTileBundleCache();
        const tile = tileById('tile_CCFC');
        const first = getTileBundle(tile, GEOMETRY_PARAMS);
        const afterWalls = getTileBundle(tile, withChanges({ walls: { wall: { height: 30 }, tower: { radius: 9 } } }));
        expect(afterWalls).toBe(first);
    });

    it('правка параметров меша даёт новый бандл', () => {
        clearTileBundleCache();
        const tile = tileById('tile_CCFC');
        const first = getTileBundle(tile, GEOMETRY_PARAMS);
        const taller = getTileBundle(tile, withChanges({ mesh: { heights: { city: 6 } } }));
        expect(taller).not.toBe(first);
    });
});
