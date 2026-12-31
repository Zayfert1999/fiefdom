/** Проверки диапазона базовой формы и редактирования каталога. */
import { describe, expect, it } from 'vitest';
import base from './expansions/base.json';
import { editBaseCityDepth, parseExpansion } from './validation';

describe('редактирование глубины города', () => {
    const tile = parseExpansion(base).tiles.find(tile => tile.id === 'tile_CCFC')!;
    const city = tile.features.find(feature => feature.type === 'city')!;
    const edit = { tileId: tile.id, featureId: city.id, depth: -38, previousDepth: city.depth };

    it('изменяет только выбранный регион в текущем каталоге', () => {
        const next = parseExpansion(editBaseCityDepth(edit, base));
        const expected = parseExpansion(base);
        expected.tiles.find(tile => tile.id === edit.tileId)!.features.find(feature => feature.id === edit.featureId)!.depth = -38;
        expect(next).toEqual(expected);
    });

    it('отклоняет значение вне диапазона и изменение по устаревшему каталогу', () => {
        expect(() => editBaseCityDepth({ ...edit, depth: 0 }, base)).toThrow(/depth/);
        expect(() => editBaseCityDepth({ ...edit, previousDepth: -20 }, base)).toThrow(/изменилась/);
    });
});
