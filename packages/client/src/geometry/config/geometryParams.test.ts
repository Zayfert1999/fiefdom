// packages/client/src/geometry/config/geometryParams.test.ts
// ============================================
// 🧪 ТЕСТЫ ПАРАМЕТРОВ ГЕОМЕТРИИ
// ============================================
// Проверяют сам файл geometryParams.json (чтобы после правок из песочницы он
// не ломался) и то, что параметры «по типу фичи» и «по тайлу» реально доходят
// до геометрии, включая ограничения дорожного шума и их вклад в ключ кеша.
// Пресеты и ключи кеша учитывают размеры декораций перекрёстков из файла.
// Шаг дорожной сетки проверяется при чтении, записи и кешировании тайла. Старые фаски бордюров отбрасываются.
// Старые пресеты дополняются значениями по умолчанию. Якорь монастыря проверяется через загрузчик Painterly.
// ============================================
import { describe, it, expect } from 'vitest';
import baseData from '@fiefdom/shared/content/expansions/base.json';
import rawParams from './geometryParams.json';
import { GEOMETRY_PARAMS, GEOMETRY_PARAMS_WARNINGS } from './loadedGeometryParams';
import {
    DEFAULT_GEOMETRY_PARAMS,
    cloneGeometryParams,
    hashGeometryParams,
    parseGeometryParams,
    resolveGeometryParams,
    resolveTileParams,
    resolveTileSeed,
    serializeGeometryParams,
    type GeometryParams,
} from './geometryParams';
import { auditTile, type AuditTile } from '../diagnostics/geometryAudit';
import { clearTileBundleCache, getTileBundle, tileBundleCacheStats } from '../cache/geometryBundleCache';
import { buildTileMesh, collectFieldPolygons, sampleMeshHeight } from '../tile/tileMesh';
import { createRoadSampler, resolveNoiseSettings, ROAD_NOISE_PARAMS } from '../tile/geometryPostProcessor';
import { createNoise2D } from '../math/perlin';
import { buildFieldRegionMeshes } from '../terrain/fieldRegions';
import { flattenTerrainHeight, tileTerrainFlatten } from '../terrain/terrainFlatten';
import { monasteryEntrance, monasteryRoadInset } from '../tile/monastery/monasteryPlacement';
import { monasteryModel, monasteryScene } from '../monasteryModel.fixture';
import { tileToWorld } from '../regions/regionStitch';
import { rotatePoint } from '../tile/generators/sides';
import { prepareModel } from '@/renderer3d/models/modelLoader';
import { tileModels } from '@/renderer3d/tiles/tileModelRegistry';
import { signedDistanceToPolygon } from '../tile/spots';
import { mergeWallParams } from '../city/walls/wallParams';

const tiles = (baseData as unknown as { tiles: AuditTile[] }).tiles;
const tileById = (id: string): AuditTile => tiles.find((t) => t.id === id)!;

it('дополняет старый пресет и включает размеры декораций в ключ кеша тайла', () => {
    const old = parseGeometryParams({ version: 1 });
    expect(old.params.junctionProps).toEqual({ enabled: true, wellSizeRatio: 0.65, signpostSizeRatio: 0.9 });
    const changed = resolveGeometryParams({ ...old.params, junctionProps: { enabled: false, wellSizeRatio: 1.2 } });
    expect(hashGeometryParams(changed, 'tile_RRRR')).not.toBe(hashGeometryParams(old.params, 'tile_RRRR'));
    const restored = parseGeometryParams(JSON.parse(serializeGeometryParams(changed)));
    expect(restored.warnings).toEqual([]);
    expect(restored.params.junctionProps).toEqual(changed.junctionProps);
});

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
        junctionProps: { ...GEOMETRY_PARAMS.junctionProps, ...changes.junctionProps },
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
    it('игнорирует фаску бордюра из старого пресета и сохраняет действующие размеры', () => {
        const { params, warnings } = parseGeometryParams({
            version: 1, roadCurbs: { bevelRatio: 0.08, widthRatio: 0.18 },
        });
        expect(warnings).toEqual([]);
        expect(params.roadCurbs.widthRatio).toBe(0.18);
        expect(serializeGeometryParams(params)).not.toContain('bevelRatio');
    });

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
            noiseByType: { city: { areaAmplitude: 9999 } },
            tessellation: { curveDensity: -5, roadSampleSpacing: 99 },
        });
        expect(params.noiseByType.city?.areaAmplitude).toBe(1000);
        expect(params.tessellation.curveDensity).toBeGreaterThan(0);
        expect(params.tessellation.roadSampleSpacing).toBe(6);
        expect(warnings.some((w) => w.includes('tessellation.roadSampleSpacing'))).toBe(true);
        expect(warnings.some((w) => w.includes('noiseByType.city.areaAmplitude'))).toBe(true);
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
        expect(params.tessellation.roadSampleSpacing).toBe(5);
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
            tessellation: { roadSampleSpacing: 1.5 },
            noise: { offsetX: 3.5 },
            noiseByType: { city: { areaAmplitude: 1, areaFrequency: 0.09 } },
            mesh: { heights: { road: 3 } },
            tiles: { tile_CCFC: { seed: 'другой', shieldAnchor: 'SW', noiseByType: { city: { areaAmplitude: 6 } } } },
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
        expect(hashGeometryParams(withChanges({ noiseByType: { city: { areaAmplitude: 3.1 } } }))).not.toBe(base);
        expect(hashGeometryParams(withChanges({ plaza: { depth: 31 } }))).not.toBe(base);
        expect(hashGeometryParams(withChanges({ mesh: { baseHeight: 5 } }))).not.toBe(base);
        expect(hashGeometryParams(withChanges({ spots: { meepleRadius: 9 } }))).not.toBe(base);
    });

    it('правка шага дорожной сетки инвалидирует кеш тайла', () => {
        const id = 'tile_RFRF';
        expect(hashGeometryParams(withChanges({ tessellation: { roadSampleSpacing: 1.5 } }), id))
            .not.toBe(hashGeometryParams(GEOMETRY_PARAMS, id));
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
    it('мигрирует городские значения старых пресетов и сохраняет канонический профиль тайла', () => {
        const { params, warnings } = parseGeometryParams({
            version: 1,
            noise: { areaAmplitude: 10, areaFrequency: 0.007, edgeFadeDistance: 19, octaves: 3 },
            noiseByType: { city: { areaAmplitude: 20 } },
            tiles: {
                tile_CCFC: { noise: { areaAmplitude: 6, areaFrequency: 0.02, edgeFadeDistance: 11 } },
                tile_CCRC: {
                    noise: { areaAmplitude: 6, edgeFadeDistance: 11 },
                    noiseByType: { city: { areaAmplitude: 8, fadeDistance: 4 } },
                },
            },
        });
        expect(warnings).toEqual([]);
        expect(params.noiseByType.city).toEqual({ areaAmplitude: 20, areaFrequency: 0.007, fadeDistance: 19 });
        expect(resolveTileParams(params, 'tile_CCFC').noiseByType.city).toEqual({
            areaAmplitude: 20, areaFrequency: 0.02, fadeDistance: 11,
        });
        expect(resolveTileParams(params, 'tile_CCRC').noiseByType.city).toEqual({
            areaAmplitude: 8, areaFrequency: 0.007, fadeDistance: 4,
        });
        const canonical = serializeGeometryParams(params);
        expect(canonical).not.toContain('edgeFadeDistance');
        expect(parseGeometryParams(JSON.parse(canonical)).params).toEqual(params);
    });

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
        const params = withChanges({ tiles: { tile_CCFC: { seed: 'pinned', noiseByType: { city: { areaAmplitude: 7 } } } } });
        const resolved = resolveTileParams(params, 'tile_CCFC');
        expect(resolved.seed).toBe('pinned');
        expect(resolved.noiseByType.city?.areaAmplitude).toBe(7);
        expect(resolved.noiseByType.road).toEqual(params.noiseByType.road);
    });

    it('индивидуальные профили тайла имеют приоритет над общими профилями', () => {
        const id = 'tile_CRRC';
        const params = withChanges({
            noiseByType: { city: { areaAmplitude: 8 }, road: { ...GEOMETRY_PARAMS.noiseByType.road } },
            tiles: { [id]: { noiseByType: { city: { areaAmplitude: 3 }, road: { lineAmplitude: 0, widthVariation: 0 } } } },
        });
        const resolved = resolveTileParams(params, id);
        expect(resolved.noiseByType.road).toMatchObject({ lineAmplitude: 0, widthVariation: 0 });
        expect(resolved.noiseByType.city?.areaAmplitude).toBe(3);
        const noisy = auditTile(tileById(id), { geometryParams: params });
        const base = auditTile(tileById(id), { geometryParams: params, noiseEnabled: false });
        expect(noisy.geometry.tessellation.lines).toEqual(base.geometry.tessellation.lines);
        expect(noisy.geometry.tessellation.areas).not.toEqual(base.geometry.tessellation.areas);
    });

    it('сохраняет параметры дороги, проверяет их диапазоны и учитывает затухание в кеше', () => {
        const tuned = withChanges({ noiseByType: { road: {
            lineAmplitude: 22, lineFrequency: 0.015, widthVariation: 0.4, endpointLockLength: 7, fadeDistance: 19,
        } } });
        const saved = parseGeometryParams(JSON.parse(serializeGeometryParams(tuned)));
        expect(saved.warnings).toEqual([]);
        expect(saved.params).toEqual(tuned);
        const onlyFade = withChanges({ noiseByType: { road: { ...GEOMETRY_PARAMS.noiseByType.road, fadeDistance: 19 } } });
        expect(hashGeometryParams(onlyFade, 'tile_RFRF')).not.toBe(hashGeometryParams(GEOMETRY_PARAMS, 'tile_RFRF'));
        const clamped = parseGeometryParams({ version: 1, noiseByType: { road: {
            lineAmplitude: -1, lineFrequency: 0, widthVariation: 51, endpointLockLength: -3, fadeDistance: 0,
        } } });
        expect(clamped.params.noiseByType.road).toEqual({
            lineAmplitude: 0, lineFrequency: 0.0001, widthVariation: 50, endpointLockLength: 0, fadeDistance: 1,
        });
        expect(clamped.warnings).toHaveLength(5);
    });

    it('загружает действующие значения из старого пресета и пропускает удалённые настройки дороги', () => {
        const tile = tileById('tile_RFRF');
        const old = parseGeometryParams({
            version: 1,
            noise: { alignNormals: false, lineAmplitude: 12, smoothIterations: 4, straightMultiplier: 0.6 },
            noiseByType: { road: {
                octaves: 4, edgeFadeDistance: 19, minTurnRadius: 28, smoothIterations: 5, lineFrequency: 0.019,
            } },
        });
        expect(old.warnings).toEqual([]);
        expect(old.params.noise).toEqual({ useSeedOffset: true, offsetX: 0, offsetY: 0 });
        expect(old.params.noiseByType.road).toEqual({ lineFrequency: 0.019, lineAmplitude: 12 });
        expect(old.params.noise).not.toHaveProperty('alignNormals');

        const legacy = auditTile(tile, { geometryParams: old.params });
        const cityNoiseChanged = auditTile(tile, {
            geometryParams: old.params, noiseByType: { city: { areaAmplitude: 900, fadeDistance: 1 } },
        });
        expect(legacy.geometry.tessellation.lines).toEqual(cityNoiseChanged.geometry.tessellation.lines);
        expect(cityNoiseChanged.outOfTile).toBe(0);
        expect(cityNoiseChanged.roadEndGap).toBe(0);
    });
});

describe('параметры доходят до геометрии', () => {
    it('дорожный семплер учитывает частоту, ручное смещение и сдвиг по зерну', () => {
        expect(GEOMETRY_PARAMS.noiseByType.road).toEqual(ROAD_NOISE_PARAMS);
        const seed = 'road-offset';
        const settings = resolveNoiseSettings({ useSeedOffset: false, offsetX: 2.3, offsetY: -1.7, lineFrequency: 0.04 });
        const sampler = createRoadSampler(seed, settings);
        const noise = createNoise2D(seed);
        const x = 12 * settings.lineFrequency + settings.offsetX;
        const y = -8 * settings.lineFrequency + settings.offsetY;
        expect(sampler.line(12, -8)).toBe(noise(x, y));
        expect(sampler.width(12, -8)).toBe(noise(x + 41.3, y + 17.9));
        const shifted = createRoadSampler(seed, { ...settings, useSeedOffset: true });
        expect(shifted.line(12, -8)).not.toBe(sampler.line(12, -8));
        expect(shifted.line(12, -8)).toBe(createRoadSampler(seed, { ...settings, useSeedOffset: true }).line(12, -8));
    });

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

    it('сохраняет поле под моделью и стандартную отметку дороги у ступени', () => {
        // Эта проверка измеряет активную маску, даже если в текущем
        // пресете песочницы выравнивание выключено.
        const geometryParams = withChanges({ shapes: { monastery: { flattenStrength: 0.7 } } });
        const params = geometryParams.mesh;
        const audit = auditTile(tileById('tile_FFRF-M'), { geometryParams, monasteryModel });
        const { geometry, features } = audit;
        const monastery = geometry.monastery!;
        const mesh = buildTileMesh(geometry, features, params, { fields: 'none' });
        const site = mesh.modelSites![0];

        expect(mesh.groups.some(group => group.surface === 'monastery')).toBe(false);
        expect(audit.spots.get(monastery.featureId)?.meeple).toEqual([site.x, site.z]);
        expect(site.y).toBeCloseTo(7.5);
        // При минимальной высоте поля фундамент из GLB уже ниже поверхности,
        // а номинальная отметка якоря совпадает с origin модели.
        expect(site.y + monasteryModel.bounds.min[1] * site.size).toBeLessThan(params.baseHeight + params.heights.field);
        expect(monasteryModel.anchors.Anchor_Entrance?.[1]).toBe(0);
        const entrance = monasteryEntrance(monasteryModel, monastery.size, monastery.turn)!;
        expect(sampleMeshHeight(mesh, ...entrance)).toBeCloseTo(params.baseHeight + params.heights.road);
        expect(sampleMeshHeight(mesh, 0, 50)).toBeCloseTo(params.baseHeight + params.heights.road);

        // Два одинаковых тайла используют одну модель и дорогу. Радиальная
        // поправка применяется к миру отдельно для каждого центра.
        const tiles = [0, 1].map(col => ({
            key: `${col},0`, col, row: 0, rotation: 90, tileId: audit.tileId,
            fields: collectFieldPolygons(geometry), flatten: tileTerrainFlatten(geometry, params, col, 0),
        }));
        const regions = buildFieldRegionMeshes(tiles, params);
        const fieldY = params.baseHeight + params.heights.field;
        for (const x of [0, 100]) {
            const underBuilding = regions.map(region => sampleMeshHeight(region.mesh, x, 0)).find(y => y !== null);
            expect(underBuilding).toBeGreaterThan(fieldY);
        }
        // При переносе или повороте тайла обе маски дают исходную высоту на шве.
        for (const tile of tiles) expect(flattenTerrainHeight(tile.flatten!, 50, 0, 9)).toBe(9);
    });

    it.each([0, 0.7, 1])('высота модели при выравнивании %s не зависит от шума', flattenStrength => {
        const geometryParams = withChanges({ shapes: { monastery: { flattenStrength } } });
        const { geometry, features } = auditTile(tileById('tile_FFFF-M'), { geometryParams, monasteryModel });
        for (const seed of ['fiefdom', 'valley', 'hill']) {
            const params = { ...geometryParams.mesh, terrain: { ...geometryParams.mesh.terrain, seed } };
            const flatten = tileTerrainFlatten(geometry, params, 3, 2);
            const mesh = buildTileMesh(geometry, features, params, { fields: 'terrain' });
            expect(mesh.modelSites![0].y).toBe(7.5);
            // Проверяем обе границы диапазона высот, а не случайные точки, близкие к среднему.
            for (const y of [6, 11]) {
                expect(flatten ? flattenTerrainHeight(flatten, 300, 200, y) : y).toBeCloseTo(y + (7.5 - y) * flattenStrength);
            }
            if (flatten) {
                expect(flattenTerrainHeight(flatten, 350, 200, 9)).toBe(9);
                expect(flattenTerrainHeight(flatten, 300 + flatten.radius + flatten.fade / 2, 200, 9))
                    .toBeCloseTo(9 + (7.5 - 9) * flattenStrength / 2);
            }
            const withoutTerrain = { ...params, terrain: { ...params.terrain, enabled: false } };
            expect(tileTerrainFlatten(geometry, withoutTerrain)).toBeUndefined();
            expect(buildTileMesh(geometry, features, withoutTerrain).modelSites![0].y).toBe(6);
        }
    });

    it.each(['tile_FFFF-M', 'tile_FFRF-M'])('%s: спот поля находится за габаритами GLB', id => {
        const inspect = (size: number) => {
            const params = withChanges({ shapes: { monastery: { size } } });
            const audit = auditTile(tileById(id), { geometryParams: params, monasteryModel });
            const site = audit.geometry.monastery!;
            const field = audit.features.find(feature => feature.type === 'field')!;
            const spot = audit.spots.get(field.id)!;
            expect(signedDistanceToPolygon(...spot.meeple, site.footprint!)).toBeLessThan(0);
            expect(spot.clearance).toBeGreaterThanOrEqual(params.spots.meepleRadius);
            return site.radius!;
        };
        expect(inspect(60)).toBeCloseTo(inspect(30) * 2);
    });

    it.each([0, 90, 180, 270])('подход, повёрнутый на %s°, стыкуется с якорем и портом', rotation => {
        const tile = tileById('tile_FFRF-M');
        const { geometry } = auditTile(tile, { geometryParams: GEOMETRY_PARAMS, monasteryModel });
        const { size, turn } = geometry.monastery!;
        const line = geometry.tessellation.lines.get('road_s')!;
        const world = ([x, z]: readonly [number, number]) => tileToWorld(3, -2, rotation, x, z);
        const anchor = world(monasteryEntrance(monasteryModel, size, turn)!);
        const start = world(line.center[0]);
        const end = world(line.center[line.center.length - 1]);
        const [dx, dz] = rotatePoint([0, -monasteryRoadInset(size)], rotation / 90);
        expect(end[0] - anchor[0]).toBeCloseTo(dx);
        expect(end[1] - anchor[1]).toBeCloseTo(dz);
        expect(start).toEqual(world([0, 50]));
    });

    it('замена модели обновляет якорь и бандл, а вспомогательный узел не расширяет габариты', () => {
        const scene = monasteryScene.clone(true);
        const anchor = scene.getObjectByName('Anchor_Entrance')!;
        anchor.position.x += 0.08;
        anchor.position.y += 2;
        const replacement = prepareModel(scene, tileModels.monastery).metadata;
        expect(replacement.bounds).toEqual(monasteryModel.bounds);
        const build = (model: typeof replacement) => getTileBundle(tileById('tile_FFRF-M'), GEOMETRY_PARAMS, model);
        const old = build(monasteryModel);
        const next = build(replacement);
        expect(build(replacement)).toBe(next);
        expect(next).not.toBe(old);
        expect(next.mesh.modelSites).toEqual(old.mesh.modelSites);
        const end = (bundle: typeof next) => {
            const { center } = bundle.geometry.tessellation.lines.get('road_s')!;
            return center[center.length - 1];
        };
        expect(end(next)[0] - end(old)[0]).toBeCloseTo(0.08 * GEOMETRY_PARAMS.shapes.monastery.size);
    });

    it('сужает тупиковую дорогу к монастырю, сохраняя ширину стыка с соседним тайлом', () => {
        const getLine = (entranceWidthRatio: number) => {
            const audit = auditTile(tileById('tile_FFRF-M'), {
                geometryParams: withChanges({ shapes: { road: { entranceWidthRatio } } }),
                noiseEnabled: false,
                monasteryModel,
            });
            return [...audit.geometry.tessellation.lines.values()][0];
        };
        const full = getLine(1);
        const tapered = getLine(0.5);
        const end = full.center.length - 1;
        const widthAt = (line: typeof full, i: number) =>
            Math.hypot(line.left[i][0] - line.right[i][0], line.left[i][1] - line.right[i][1]);

        expect(tapered.center).toEqual(full.center);
        expect(widthAt(tapered, 0)).toBeCloseTo(widthAt(full, 0));
        expect(widthAt(tapered, end)).toBeCloseTo(widthAt(full, end) * 0.5);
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
    it('различает зерно экземпляра и переиспользует бандл с одинаковым итоговым зерном', () => {
        clearTileBundleCache();
        const tile = tileById('tile_RFRF');
        const first = { ...tile, geometrySeed: 'sandbox:tile_RFRF:4' };
        const second = { ...tile, geometrySeed: 'sandbox:tile_RFRF:7' };
        const bundle = getTileBundle(first, GEOMETRY_PARAMS);
        expect(getTileBundle({ ...first }, GEOMETRY_PARAMS)).toBe(bundle);
        expect(getTileBundle(second, GEOMETRY_PARAMS)).not.toBe(bundle);
        const params = withChanges({ tiles: { [tile.id]: { seed: 'pinned' } } });
        expect(getTileBundle(first, params)).toBe(getTileBundle(second, params));
        expect(resolveTileSeed(first, params, '  manual  ')).toBe('manual');
        expect(resolveTileSeed(tile, GEOMETRY_PARAMS)).toBe(tile.id);
    });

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
