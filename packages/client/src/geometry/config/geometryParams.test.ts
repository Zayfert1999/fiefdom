/** Проверяет контракт пресета, влияние параметров на геометрию и ключи кеша бандлов. */
import { describe, it, expect, vi } from 'vitest';
import { getTileDefinitions } from '@fiefdom/shared/content/tileData';
import rawParams from './geometryParams.json';
import { GEOMETRY_PARAMS } from './loadedGeometryParams';
import {
    cloneGeometryParams,
    hashGeometryParams,
    parseGeometryParams,
    serializeGeometryParams,
    type GeometryParams,
} from './geometryParams';
import { auditTile } from '../diagnostics/geometryAudit';
import { clearTileBundleCache, getTileBundle, tileBundleCacheStats } from '../cache/geometryBundleCache';
import { buildTileMesh, collectFieldPolygons, sampleMeshHeight } from '../tile/tileMesh';
import { createTileNoise } from '../tile/geometryPostProcessor';
import { createNoise2D } from '../math/perlin';
import { buildFieldRegionMeshes } from '../terrain/fieldRegions';
import { terrainFlattenWeight, tileTerrainFlattenAreas } from '../terrain/terrainFlatten';
import { modelWorldScale } from '../modelSizing';
import { monasteryEntrance, monasteryRoadInset } from '../tile/monastery/monasteryPlacement';
import { monasteryModel, monasteryScene } from '../monasteryModel.fixture';
import { tileToWorld } from '../regions/regionStitch';
import { rotatePoint } from '../tile/generators/sides';
import { prepareModel } from '@/renderer3d/models/modelLoader';
import { tileModels } from '@/renderer3d/tiles/tileModelRegistry';
import { signedDistanceToPolygon } from '../tile/spots';

const tiles = getTileDefinitions();
const tileById = (id: string) => ({ ...tiles.find((t) => t.id === id)!, geometrySeed: id });

it('включает размеры декораций в ключ кеша тайла', () => {
    const old = parseGeometryParams(rawParams);
    const { decor } = old.params;
    const changed = { ...old.params, decor: { ...decor, wellDiameter: decor.wellDiameter / 2 } };
    expect(hashGeometryParams(changed, 'tile')).not.toBe(hashGeometryParams(old.params, 'tile'));
    const fountain = { ...old.params, decor: { ...decor, fountainDiameter: decor.fountainDiameter / 2 } };
    expect(hashGeometryParams(fountain, 'tile')).toBe(hashGeometryParams(old.params, 'tile'));
    const restored = parseGeometryParams(JSON.parse(serializeGeometryParams(changed)));
    expect(restored.warnings).toEqual([]);
    expect(restored.params.decor).toEqual(changed.decor);
});

it.each([[0.9, 0.06], [0.5, 0.05]])('переносит прежний размер дорожного колодца %s', (wellSizeRatio, wellDiameter) => {
    const legacy = { ...rawParams, junctionProps: { enabled: false, wellSizeRatio, signpostSizeRatio: 0.8 } };
    Reflect.deleteProperty(legacy, 'decor');
    const { params } = parseGeometryParams(legacy);
    expect(params.junctionProps).toEqual({ enabled: false });
    expect(params.decor).toEqual({ wellDiameter, fountainDiameter: 0.12, signpostWidth: 0.08 });
});

const signature = (id: string, params: GeometryParams): string =>
    auditTile(tileById(id), { geometryParams: params }).signature;

// 📄 ФАЙЛ geometryParams.json
describe('geometryParams.json', () => {
    it('записан в каноническом виде: все параметры на месте, порядок и формат как после сохранения из песочницы', () => {
        const parsed = parseGeometryParams(rawParams).params;
        expect(JSON.stringify(rawParams, null, 2) + '\n').toBe(serializeGeometryParams(parsed));
    });

    it('отклоняет исходный JSON без обязательного поля при загрузке модуля', async () => {
        const source = structuredClone(rawParams);
        Reflect.deleteProperty(source.spots, 'precision');
        vi.resetModules();
        vi.doMock('./geometryParams.json', () => ({ default: source }));
        try {
            await expect(import('./loadedGeometryParams')).rejects.toThrow('geometryParams.spots.precision');
        } finally {
            vi.doUnmock('./geometryParams.json');
            vi.resetModules();
        }
    });
});

// 🔍 РАЗБОР
describe('parseGeometryParams', () => {
    it('переносит прежние размеры моделей в доли тайла и сохраняет параметры посадки', () => {
        const { scale: monasteryScale, ...monastery } = rawParams.shapes.monastery;
        const { scale: gardenScale, ...garden } = rawParams.garden;
        const legacy = { ...rawParams, shapes: { ...rawParams.shapes,
            monastery: { size: modelWorldScale(monasteryScale), ...monastery },
        }, garden: { size: modelWorldScale(gardenScale), ...garden } };
        expect(parseGeometryParams(legacy).params).toEqual(rawParams);
        for (const garden of [{ scale: 0.6 }, { size: 60 }]) {
            expect(parseGeometryParams({ ...legacy, garden }).params.garden).toEqual({ scale: 0.6, ...monastery });
        }
        expect(() => parseGeometryParams({ ...rawParams, garden: { size: 29 } })).toThrow('geometryParams.garden.scale');
    });

    it('отклоняет старые поля, пропуски и неверный тип', () => {
        expect(() => parseGeometryParams({ ...rawParams, generation: {} })).toThrow('geometryParams.generation');
        expect(() => parseGeometryParams({ ...rawParams, tiles: {} })).toThrow('geometryParams.tiles');
        expect(() => parseGeometryParams({})).toThrow('geometryParams.shapes');
        expect(() => parseGeometryParams({ ...rawParams, spots: { ...rawParams.spots, precision: 'много' } }))
            .toThrow('geometryParams.spots.precision');
    });

    it('отклоняет бесконечность и недопустимый диапазон', () => {
        for (const precision of [0, Infinity]) {
            expect(() => parseGeometryParams({ ...rawParams, spots: { ...rawParams.spots, precision } }))
                .toThrow('geometryParams.spots.precision');
        }
    });

    it('проверяет целочисленность и взаимный порядок границ', () => {
        const config = cloneGeometryParams(GEOMETRY_PARAMS);
        config.mesh.terrain.octaves = 1.5;
        expect(() => parseGeometryParams(config)).toThrow('geometryParams.mesh.terrain.octaves');
        config.mesh.terrain.octaves = GEOMETRY_PARAMS.mesh.terrain.octaves;
        config.tessellation.maxRingPoints = 2;
        expect(() => parseGeometryParams(config)).toThrow('geometryParams.tessellation.maxRingPoints');
    });

    it('возвращает исходный объект и сохраняет значения за пределами ползунков', () => {
        const config = cloneGeometryParams(GEOMETRY_PARAMS);
        config.tessellation.roadSampleSpacing = 8;
        Object.freeze(config.tessellation);
        Object.freeze(config);
        expect(parseGeometryParams(config).params).toBe(config);
        expect(config.tessellation.roadSampleSpacing).toBe(8);
    });

    it('сериализация и разбор обратимы, включая профили шума по типу', () => {
        const params = { ...GEOMETRY_PARAMS,
            shapes: { ...GEOMETRY_PARAMS.shapes, road: { ...GEOMETRY_PARAMS.shapes.road, width: 24 } },
            tessellation: { ...GEOMETRY_PARAMS.tessellation, roadSampleSpacing: 1.5 },
            noise: { ...GEOMETRY_PARAMS.noise, offsetX: 3.5 },
            noiseByType: { ...GEOMETRY_PARAMS.noiseByType, city: { ...GEOMETRY_PARAMS.noiseByType.city, areaAmplitude: 1, areaFrequency: 0.09 } },
            mesh: { ...GEOMETRY_PARAMS.mesh, heights: { ...GEOMETRY_PARAMS.mesh.heights, road: 3 } },
        };
        const roundTrip = parseGeometryParams(JSON.parse(serializeGeometryParams(params)));
        expect(roundTrip.warnings).toEqual([]);
        expect(roundTrip.params).toEqual(params);
    });
});

// #️⃣ ХЭШ
describe('hashGeometryParams', () => {
    it('не зависит от порядка ключей во входном JSON', () => {
        const a = parseGeometryParams({ ...rawParams, junction: { ...rawParams.junction, depth: 30, cornerRadius: 9 } }).params;
        const b = parseGeometryParams({ ...rawParams, junction: { cornerRadius: 9, depth: 30 } }).params;
        expect(hashGeometryParams(a)).toBe(hashGeometryParams(b));
    });

    it('меняется при правке любого параметра', () => {
        const base = hashGeometryParams(GEOMETRY_PARAMS);
        expect(hashGeometryParams({
            ...GEOMETRY_PARAMS,
            noiseByType: {
                ...GEOMETRY_PARAMS.noiseByType,
                city: { ...GEOMETRY_PARAMS.noiseByType.city, areaAmplitude: 3.1 },
            },
        })).not.toBe(base);
        expect(hashGeometryParams({ ...GEOMETRY_PARAMS, junction: { ...GEOMETRY_PARAMS.junction, depth: 31 } })).not.toBe(base);
        expect(hashGeometryParams({ ...GEOMETRY_PARAMS, mesh: { ...GEOMETRY_PARAMS.mesh, baseHeight: 5 } })).not.toBe(base);
        expect(hashGeometryParams({ ...GEOMETRY_PARAMS, spots: { ...GEOMETRY_PARAMS.spots, meepleRadius: 9 } })).not.toBe(base);
    });

    it('правка шага дорожной сетки инвалидирует кеш тайла', () => {
        expect(hashGeometryParams({ ...GEOMETRY_PARAMS, tessellation: { ...GEOMETRY_PARAMS.tessellation, roadSampleSpacing: 1.5 } }, 'tile'))
            .not.toBe(hashGeometryParams(GEOMETRY_PARAMS, 'tile'));
    });

    it('высота стены меняет общий хэш и сохраняет хэш бандла', () => {
        const base = GEOMETRY_PARAMS;
        const taller = { ...GEOMETRY_PARAMS, walls: { ...GEOMETRY_PARAMS.walls, wall: { ...GEOMETRY_PARAMS.walls.wall, height: 30 } } };
        expect(hashGeometryParams(taller)).not.toBe(hashGeometryParams(base));
        expect(hashGeometryParams(taller, 'tile')).toBe(hashGeometryParams(base, 'tile'));
        // правка чего-то другого по-прежнему меняет хэш и без стен
        expect(hashGeometryParams({ ...GEOMETRY_PARAMS, junction: { ...GEOMETRY_PARAMS.junction, depth: 31 } }, 'tile')).not.toBe(
            hashGeometryParams(base, 'tile')
        );
    });

    it('толщина включённой стены меняет хэш бандла для резерва у сада', () => {
        const base = GEOMETRY_PARAMS;
        const wider = { ...base, walls: { ...base.walls, enabled: true,
            wall: { ...base.walls.wall, width: base.walls.wall.width + 1 } } };
        expect(hashGeometryParams(wider, 'tile')).not.toBe(hashGeometryParams(base, 'tile'));
        const off = { ...base, walls: { ...base.walls, enabled: false } };
        expect(hashGeometryParams({ ...wider, walls: { ...wider.walls, enabled: false } }, 'tile'))
            .toBe(hashGeometryParams(off, 'tile'));
    });

});

describe('профиль шума дороги', () => {
    it('переносит прежний пресет дорог и перекрёстков', () => {
        const { junction, mesh, noiseByType, ...rest } = rawParams;
        const legacy = {
            ...rest,
            plaza: { ...junction, clusterTolerance: 3, cornerRoundness: 1 },
            mesh: { ...mesh, heights: { ...mesh.heights, plaza: 3 } },
            noiseByType: {
                ...noiseByType,
                road: { lineAmplitude: 20, lineFrequency: 0.02, widthVariation: 0.7, endpointLockLength: 6, fadeDistance: 25 },
            },
        };
        const { params } = parseGeometryParams(legacy);
        expect(params.junction).toEqual(junction);
        expect(params.mesh.heights).toEqual(mesh.heights);
        expect(params.noiseByType.road).toEqual({
            deformationAmplitude: 10, noiseAmplitude: 1.5, noiseFrequency: 0.02, endpointLockLength: 6,
        });
    });

    it('сохраняет параметры дороги, проверяет их диапазоны и учитывает амплитуду в кеше', () => {
        const tuned = {
            ...GEOMETRY_PARAMS,
            noiseByType: {
                ...GEOMETRY_PARAMS.noiseByType,
                road: {
                    ...GEOMETRY_PARAMS.noiseByType.road,
                    noiseAmplitude: 22,
                    noiseFrequency: 0.015,
                    deformationAmplitude: 8,
                    endpointLockLength: 7,
                },
            },
        };
        const saved = parseGeometryParams(JSON.parse(serializeGeometryParams(tuned)));
        expect(saved.warnings).toEqual([]);
        expect(saved.params).toEqual(tuned);
        const onlyBend = { ...GEOMETRY_PARAMS, noiseByType: { ...GEOMETRY_PARAMS.noiseByType, road: { ...GEOMETRY_PARAMS.noiseByType.road, deformationAmplitude: 19 } } };
        expect(hashGeometryParams(onlyBend, 'tile')).not.toBe(hashGeometryParams(GEOMETRY_PARAMS, 'tile'));
        expect(() => parseGeometryParams({ ...rawParams,
            noiseByType: { ...rawParams.noiseByType, road: { ...rawParams.noiseByType.road, noiseAmplitude: -1 } },
        })).toThrow('geometryParams.noiseByType.road.noiseAmplitude');
    });

});

describe('параметры доходят до геометрии', () => {
    it('дорожный семплер учитывает частоту, ручное смещение и сдвиг по зерну', () => {
        const seed = 'road-offset';
        const settings = { ...GEOMETRY_PARAMS.noise, ...GEOMETRY_PARAMS.noiseByType.road, useSeedOffset: false, offsetX: 2.3, offsetY: -1.7, noiseFrequency: 0.04 };
        const sampler = createTileNoise(seed, settings)(settings.noiseFrequency);
        const noise = createNoise2D(seed);
        const x = 12 * settings.noiseFrequency + settings.offsetX;
        const y = -8 * settings.noiseFrequency + settings.offsetY;
        expect(sampler(12, -8)).toBe(noise(x, y));
        const shifted = createTileNoise(seed, { ...settings, useSeedOffset: true })(settings.noiseFrequency);
        expect(shifted(12, -8)).not.toBe(sampler(12, -8));
        expect(shifted(12, -8)).toBe(createTileNoise(seed, { ...settings, useSeedOffset: true })(settings.noiseFrequency)(12, -8));
    });

    // CCFC — город с дугой (шум виден), FFFF-M — монастырь
    const CITY = 'tile_CCFC';
    const MONASTERY = 'tile_FFFF-M';

    it('настройки города меняют только город, не монастырь', () => {
        const params = { ...GEOMETRY_PARAMS, noiseByType: { ...GEOMETRY_PARAMS.noiseByType, city: { ...GEOMETRY_PARAMS.noiseByType.city, areaAmplitude: 9 } } };
        expect(signature(CITY, params)).not.toBe(signature(CITY, GEOMETRY_PARAMS));
        expect(signature(MONASTERY, params)).toBe(signature(MONASTERY, GEOMETRY_PARAMS));
    });

    it('настройки дороги меняют дороги, но не города', () => {
        const params = { ...GEOMETRY_PARAMS, noiseByType: { ...GEOMETRY_PARAMS.noiseByType, road: { ...GEOMETRY_PARAMS.noiseByType.road, noiseAmplitude: 9 } } };
        expect(signature('tile_CRRC', params)).not.toBe(signature('tile_CRRC', GEOMETRY_PARAMS));
        expect(signature(CITY, params)).toBe(signature(CITY, GEOMETRY_PARAMS));
    });

    it('radius мипла из spots доходит до аудита: большой радиус даёт предупреждения о тесноте', () => {
        const roomy = auditTile(tileById('tile_CRRC'), {
            geometryParams: { ...GEOMETRY_PARAMS, spots: { ...GEOMETRY_PARAMS.spots, meepleRadius: 3 } },
            });
        const cramped = auditTile(tileById('tile_CRRC'), {
            geometryParams: { ...GEOMETRY_PARAMS, spots: { ...GEOMETRY_PARAMS.spots, meepleRadius: 14 } },
            });
        expect(roomy.issues.some((i) => i.code === 'spot-tight')).toBe(false);
        expect(cramped.issues.some((i) => i.code === 'spot-tight')).toBe(true);
    });

    it('сохраняет поле под моделью и стандартную отметку дороги у ступени', () => {
        // Эта проверка измеряет активную маску, даже если в текущем
        // пресете песочницы выравнивание выключено.
        const geometryParams = { ...GEOMETRY_PARAMS, shapes: { ...GEOMETRY_PARAMS.shapes, monastery: { ...GEOMETRY_PARAMS.shapes.monastery, flattenStrength: 0.7 } } };
        const params = geometryParams.mesh;
        const audit = auditTile(tileById('tile_FFRF-M'), { geometryParams, monasteryModel });
        const { geometry, features } = audit;
        const monastery = geometry.monastery!;
        const mesh = buildTileMesh(geometry, features, params, { fields: 'none' });
        const site = mesh.modelSites!.find(site => site.kind === 'monastery')!;
        expect((monasteryModel.bounds.max[0] - monasteryModel.bounds.min[0]) * site.worldScale).toBeCloseTo(39.75);
        expect((monasteryModel.bounds.max[2] - monasteryModel.bounds.min[2]) * site.worldScale).toBeCloseTo(34.7);

        expect(mesh.groups.some(group => group.surface === 'monastery')).toBe(false);
        expect(audit.spots.get(monastery.featureId)?.meeple).toEqual([site.x, site.z]);
        expect(site.y).toBeCloseTo(7.5);
        // При минимальной высоте поля фундамент из GLB уже ниже поверхности,
        // а номинальная отметка якоря совпадает с origin модели.
        expect(site.y + monasteryModel.bounds.min[1] * site.worldScale).toBeLessThan(params.baseHeight + params.heights.field);
        expect(monasteryModel.anchors.Anchor_Entrance?.[1]).toBe(0);
        const entrance = monasteryEntrance(monasteryModel, monastery.worldScale, monastery.turn)!;
        expect(sampleMeshHeight(mesh, ...entrance)).toBeCloseTo(params.baseHeight + params.heights.road);
        expect(sampleMeshHeight(mesh, 0, 50)).toBeCloseTo(params.baseHeight + params.heights.road);

        // Два одинаковых тайла используют одну модель и дорогу.
        // Площадки выравнивания поворачиваются вместе с тайлами.
        const tiles = [0, 1].map(col => ({
            key: `${col},0`, col, row: 0, rotation: 90, tileId: audit.tileId,
            fields: collectFieldPolygons(geometry), flattenAreas: tileTerrainFlattenAreas(geometry, params, col, 0, 90),
        }));
        const regions = buildFieldRegionMeshes(tiles, params);
        const fieldY = params.baseHeight + params.heights.field;
        for (const x of [0, 100]) {
            const underBuilding = regions.map(region => sampleMeshHeight(region.mesh, x, 0)).find(y => y !== null);
            expect(underBuilding).toBeGreaterThan(fieldY);
        }
        // При переносе или повороте тайла обе маски дают исходную высоту на шве.
        for (const tile of tiles) expect(terrainFlattenWeight(tile.flattenAreas[0], 50, 0)).toBe(0);
    });

    it.each([0, 0.7, 1])('высота модели при выравнивании %s не зависит от шума', flattenStrength => {
        const geometryParams = { ...GEOMETRY_PARAMS, shapes: { ...GEOMETRY_PARAMS.shapes, monastery: { ...GEOMETRY_PARAMS.shapes.monastery, flattenStrength } } };
        const { geometry, features } = auditTile(tileById('tile_FFFF-M'), { geometryParams, monasteryModel });
        for (const seed of ['fiefdom', 'valley', 'hill']) {
            const params = { ...geometryParams.mesh, terrain: { ...geometryParams.mesh.terrain, seed } };
            const [flatten] = tileTerrainFlattenAreas(geometry, params, 3, 2);
            const mesh = buildTileMesh(geometry, features, params, { fields: 'terrain' });
            expect(mesh.modelSites![0].y).toBe(7.5);
            expect(flatten ? terrainFlattenWeight(flatten, 300, 200) : 0).toBeCloseTo(flattenStrength);
            if (flatten) {
                const side = flatten.bounds.maxX - flatten.fade;
                expect(terrainFlattenWeight(flatten, 350, 200)).toBe(0);
                expect(terrainFlattenWeight(flatten, side + flatten.fade / 2, 200)).toBeCloseTo(flattenStrength / 2);
                expect(terrainFlattenWeight(flatten, side + flatten.fade, 200)).toBe(0);
            }
            const withoutTerrain = { ...params, terrain: { ...params.terrain, enabled: false } };
            expect(tileTerrainFlattenAreas(geometry, withoutTerrain)).toEqual([]);
            expect(buildTileMesh(geometry, features, withoutTerrain).modelSites![0].y).toBe(6);
        }
    });

    it.each(['tile_FFFF-M', 'tile_FFRF-M'])('%s: спот поля находится за габаритами GLB', id => {
        const inspect = (scale: number) => {
            const params = { ...GEOMETRY_PARAMS, shapes: { ...GEOMETRY_PARAMS.shapes, monastery: { ...GEOMETRY_PARAMS.shapes.monastery, scale } } };
            const audit = auditTile(tileById(id), { geometryParams: params, monasteryModel });
            const site = audit.geometry.monastery!;
            const field = audit.features.find(feature => feature.type === 'field')!;
            const spot = audit.spots.get(field.id)!;
            expect(signedDistanceToPolygon(...spot.meeple, site.footprint!)).toBeLessThan(0);
            expect(spot.clearance).toBeGreaterThanOrEqual(params.spots.meepleRadius);
            return Math.max(...site.footprint![0].map(([x]) => x)) - Math.min(...site.footprint![0].map(([x]) => x));
        };
        expect(inspect(0.6)).toBeCloseTo(inspect(0.3) * 2);
    });

    it.each([0, 90, 180, 270])('подход, повёрнутый на %s°, стыкуется с якорем и портом', rotation => {
        const tile = tileById('tile_FFRF-M');
        const { geometry } = auditTile(tile, { geometryParams: GEOMETRY_PARAMS, monasteryModel });
        const { worldScale, turn } = geometry.monastery!;
        const line = geometry.tessellation.lines.get('road_s')!;
        const world = ([x, z]: readonly [number, number]) => tileToWorld(3, -2, rotation, x, z);
        const anchor = world(monasteryEntrance(monasteryModel, worldScale, turn)!);
        const start = world(line.center[0]);
        const end = world(line.center[line.center.length - 1]);
        const [dx, dz] = rotatePoint([0, -monasteryRoadInset(worldScale)], rotation / 90);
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
        expect(end(next)[0] - end(old)[0]).toBeCloseTo(0.08 * modelWorldScale(GEOMETRY_PARAMS.shapes.monastery.scale));
    });

    it('сужает тупиковую дорогу к монастырю, сохраняя ширину стыка с соседним тайлом', () => {
        const getLine = (entranceWidthRatio: number) => {
            const audit = auditTile(tileById('tile_FFRF-M'), {
                geometryParams: { ...GEOMETRY_PARAMS, shapes: { ...GEOMETRY_PARAMS.shapes, road: { ...GEOMETRY_PARAMS.shapes.road, entranceWidthRatio } } },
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
        const deep = {
            ...GEOMETRY_PARAMS,
            shapes: {
                ...GEOMETRY_PARAMS.shapes,
                road: { ...GEOMETRY_PARAMS.shapes.road, endOverlap: GEOMETRY_PARAMS.shapes.road.endOverlap + 6 },
            },
        };
        // у тайла с тупиковой дорогой, упирающейся в город, торец оказывается глубже
        expect(signature('tile_CCRC', deep)).not.toBe(signature('tile_CCRC', GEOMETRY_PARAMS));
        // а тайл без таких дорог не меняется
        expect(signature('tile_CCCC-S', deep)).toBe(signature('tile_CCCC-S', GEOMETRY_PARAMS));

        expect(() => parseGeometryParams({ ...rawParams,
            shapes: { ...rawParams.shapes, road: { ...rawParams.shapes.road, endOverlap: 99 } },
        })).toThrow('geometryParams.shapes.road.endOverlap');
    });

    it('ширина дороги из shapes.road.width доходит до геометрии', () => {
        // Берём значение, отличное от текущего в geometryParams.json: иначе подписи совпадут сами собой
        const current = GEOMETRY_PARAMS.shapes.road.width;
        const other = {
            ...GEOMETRY_PARAMS,
            shapes: {
                ...GEOMETRY_PARAMS.shapes,
                road: { ...GEOMETRY_PARAMS.shapes.road, width: current > 14 ? current - 4 : current + 4 },
            },
        };
        expect(signature('tile_CRRC', other)).not.toBe(signature('tile_CRRC', GEOMETRY_PARAMS));
    });
});

// 🗄 КЭШ БАНДЛОВ
describe('кэш бандлов', () => {
    it('переиспользует бандл только при совпадении шаблона, зерна и геометрических параметров', () => {
        clearTileBundleCache();
        const first = { ...tileById('tile_CCFC'), geometrySeed: 'first' };
        const second = { ...first, geometrySeed: 'second' };
        const bundle = getTileBundle(first, GEOMETRY_PARAMS);
        expect(getTileBundle({ ...first }, cloneGeometryParams(GEOMETRY_PARAMS))).toBe(bundle);
        expect(getTileBundle(second, GEOMETRY_PARAMS).geometrySeed).toBe('second');
        expect(getTileBundle(second, GEOMETRY_PARAMS)).not.toBe(bundle);
        expect(getTileBundle({ ...tileById('tile_CFCF'), geometrySeed: first.geometrySeed }, GEOMETRY_PARAMS)).not.toBe(bundle);
        expect(tileBundleCacheStats()).toEqual({ size: 3, misses: 3, hits: 2 });
    });

    it('временное зерно аудита оставляет игровой экземпляр и конфигурацию неизменными', () => {
        const tile = { ...tileById('tile_CCFC'), geometrySeed: 'game-instance' };
        const params = cloneGeometryParams(GEOMETRY_PARAMS);
        const first = auditTile(tile, { geometryParams: params });
        const preview = auditTile(tile, { geometryParams: params, seedOverride: ' preview ' });
        expect(preview.seed).toBe('preview');
        expect(preview.signature).not.toBe(first.signature);
        expect(auditTile(tile, { geometryParams: params }).signature).toBe(first.signature);
        expect(getTileBundle(tile, params).geometrySeed).toBe('game-instance');
        expect(params).toEqual(GEOMETRY_PARAMS);
    });

    it('правка параметров стен не сбрасывает кэш бандлов тайлов', () => {
        clearTileBundleCache();
        const tile = tileById('tile_CCFC');
        const first = getTileBundle(tile, GEOMETRY_PARAMS);
        const afterWalls = getTileBundle(tile, {
            ...GEOMETRY_PARAMS,
            walls: {
                ...GEOMETRY_PARAMS.walls,
                wall: { ...GEOMETRY_PARAMS.walls.wall, height: 30 },
                tower: { ...GEOMETRY_PARAMS.walls.tower, radius: 9 },
            },
        });
        expect(afterWalls).toBe(first);
    });

    it('правка параметров меша даёт новый бандл', () => {
        clearTileBundleCache();
        const tile = tileById('tile_CCFC');
        const first = getTileBundle(tile, GEOMETRY_PARAMS);
        const taller = getTileBundle(tile, { ...GEOMETRY_PARAMS, mesh: { ...GEOMETRY_PARAMS.mesh, heights: { ...GEOMETRY_PARAMS.mesh.heights, city: 6 } } });
        expect(taller).not.toBe(first);
    });
});
