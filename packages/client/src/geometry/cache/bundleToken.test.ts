// packages/client/src/geometry/cache/bundleToken.test.ts
// ============================================
// 🧪 ТЕСТЫ ТОКЕНА БАНДЛА И ИНВАЛИДАЦИИ КЭШЕЙ РЕГИОНОВ
// ============================================
import { GEOMETRY_PARAMS } from '../config/loadedGeometryParams';
import { describe, it, expect } from 'vitest';
import { bundleToken, geometryTileId } from './bundleToken';
import { buildFieldRegions, type FieldRegionTile } from '../terrain/fieldRegions';
import { buildCityRegions } from '../city/cityRegions';
import { CityWallCache, buildCityWallModels } from '../city/walls/cityWalls';
import { crossTiles } from '../city/walls/wallTestFixtures';

describe('bundleToken', () => {
    it('один объект — один токен, разные объекты — разные токены', () => {
        const a = {};
        const b = {};
        expect(bundleToken(a)).toBe(bundleToken(a));
        expect(bundleToken(a)).not.toBe(bundleToken(b));
    });

    it('geometryTileId сохраняет id тайла и добавляет токен', () => {
        const bundle = {};
        expect(geometryTileId('tile_CCRC', bundle)).toBe(`tile_CCRC~${bundleToken(bundle)}`);
    });
});

describe('смена геометрии тайла меняет подпись региона (и тем самым ключ кэша)', () => {
    const fieldTile = (bundle: object): FieldRegionTile => ({
        key: '0,0',
        col: 0,
        row: 0,
        rotation: 0,
        tileId: geometryTileId('tile_FFFF', bundle),
        fields: [{ featureId: 'f', polygon: [[[-50, -50], [50, -50], [50, 50], [-50, 50]]] }],
    });

    it('поля: пересобранный бандл даёт другую подпись, тот же бандл — прежнюю', () => {
        const before = {};
        const after = {};
        expect(buildFieldRegions([fieldTile(before)])[0].signature).toBe(buildFieldRegions([fieldTile(before)])[0].signature);
        expect(buildFieldRegions([fieldTile(after)])[0].signature).not.toBe(buildFieldRegions([fieldTile(before)])[0].signature);
    });

    it('стены: пересобранный бандл даёт другую подпись и новую модель вместо кэшированной', () => {
        const params = GEOMETRY_PARAMS.walls;
        const cache = new CityWallCache();
        const withToken = (bundle: object) => crossTiles().map((tile) => ({ ...tile, tileId: geometryTileId(tile.tileId, bundle) }));

        const before = {};
        const first = buildCityWallModels(buildCityRegions(withToken(before)), params, cache);
        expect(buildCityWallModels(buildCityRegions(withToken(before)), params, cache)[0]).toBe(first[0]);

        const rebuilt = buildCityWallModels(buildCityRegions(withToken({})), params, cache);
        expect(rebuilt[0]).not.toBe(first[0]);
        expect(buildCityRegions(withToken(before))[0].geometrySignature).not.toBe(rebuilt[0].signature);
    });
});
