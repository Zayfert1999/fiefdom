/** Проверки SVG-карточек тайлов: поверхности, проекция модели и щиты. */
import { describe, it, expect } from 'vitest';
import { getTileDefinitions } from '@fiefdom/shared/content/tileData';
import type { TileDefinition } from '@fiefdom/shared/game/types';
import { GEOMETRY_PARAMS } from '../config/loadedGeometryParams';
import { getTileBundle } from '../cache/geometryBundleCache';
import { buildTileSvgModel } from './tileSvg';
import { monasteryModel } from '../monasteryModel.fixture';

const tiles = getTileDefinitions();
const bundleOf = (tile: TileDefinition) => getTileBundle({ ...tile, geometrySeed: tile.id }, GEOMETRY_PARAMS, monasteryModel);

describe('2D-модель тайла (tileSvg)', () => {
    it.each(tiles.map((tile) => tile.id))('%s: есть контуры, пути не пустые', (id) => {
        const tile = tiles.find((t) => t.id === id)!;
        const model = buildTileSvgModel(bundleOf(tile), tile);

        expect(model.layers.length).toBeGreaterThan(0);
        expect(model.layers.some(layer => layer.kind === 'monastery'))
            .toBe(tile.features.some(feature => feature.type === 'monastery'));
        for (const layer of model.layers) {
            expect(layer.d.startsWith('M')).toBe(true);
            expect(layer.d).not.toContain('NaN');
        }
    });

    it('берёт координаты щита из описания города при любом зерне тайла', () => {
        for (const tile of tiles) {
            const expected = tile.features.flatMap(feature => feature.type === 'city' && feature.shieldSpot
                ? [{ featureId: feature.id, ...feature.shieldSpot }] : []);
            expect(buildTileSvgModel(bundleOf(tile), tile).shields).toEqual(expected);
            if (expected.length > 0) {
                const variant = getTileBundle({ ...tile, geometrySeed: 'shield-variant' }, GEOMETRY_PARAMS, monasteryModel);
                expect(buildTileSvgModel(variant, tile).shields).toEqual(expected);
            }
        }
    });

    it('слои идут от полей к городам: поле никогда не рисуется поверх города', () => {
        const rank = { field: 0, road: 1, city: 2, monastery: 2, plaza: 3 } as const;
        for (const tile of tiles) {
            const model = buildTileSvgModel(bundleOf(tile), tile);
            const ranks = model.layers.map((layer) => rank[layer.kind]);
            expect([...ranks].sort((a, b) => a - b)).toEqual(ranks);
        }
    });

    it('без описания тайла щитов нет', () => {
        const tile = tiles.find((t) => t.features.some((f) => f.shieldSpot))!;
        const model = buildTileSvgModel(bundleOf(tile));
        expect(model.shields).toEqual([]);
    });
});
