/** Проверки подсветки игровых регионов и выбора цвета владельцев. */
import { describe, expect, it } from 'vitest';
import type { FeatureType, PlacedTile, PreviewTile, TileFeature } from '@fiefdom/shared/game/types';
import { resolveGameContent } from '@fiefdom/shared/content/resolveGameContent';
import { computeRegionHighlights, regionColors, selectFieldHighlights, type HighlightInput } from './regionHighlights';

const feature = (id: string, type: FeatureType): TileFeature => ({
  id,
  type,
  ports: [],
  meepleSpot: { x: 0, y: 0 },
});

const tile = (x: number, y: number, features: TileFeature[]): PlacedTile => ({
  templateId: 't',
  x,
  y,
  rotation: 0,
  features,
  derivedPorts: [],
});

/** Фейковый RegionManager: ключ фичи → счётчики миплов по игрокам */
const fakeRegions = (regions: Record<string, Record<string, number>>): HighlightInput['regionManager'] => ({
  getMajorityWeights: counts => counts.get('meeple') ?? new Map(),
  getFeatureOwners: (key) => Object.keys(regions[key] ?? {}),
  getMetadata: (key) =>
    regions[key] ? ({ unitCounts: new Map([['meeple', new Map(Object.entries(regions[key]))]]) } as never) : undefined,
});

const players = [
  { id: 'a', color: '#ff5555' },
  { id: 'b', color: '#5555ff' },
];

describe('regionColors', () => {
  it('без владельца — null', () => {
    expect(regionColors(fakeRegions({}), '0,0:c', players)).toBeNull();
  });

  it('один владелец — его цвет', () => {
    expect(regionColors(fakeRegions({ '0,0:c': { a: 1 } }), '0,0:c', players)).toEqual(['#ff5555']);
  });

  it('побеждает тот, у кого больше миплов', () => {
    const rm = fakeRegions({ '0,0:c': { a: 1, b: 3 } });
    expect(regionColors(rm, '0,0:c', players)).toEqual(['#5555ff']);
  });

  it('при равенстве — оба цвета в стабильном порядке', () => {
    const forward = fakeRegions({ '0,0:c': { a: 2, b: 2 } });
    const backward = fakeRegions({ '0,0:c': { b: 2, a: 2 } });
    expect(regionColors(forward, '0,0:c', players)).toEqual(['#5555ff', '#ff5555']);
    expect(regionColors(backward, '0,0:c', players)).toEqual(['#5555ff', '#ff5555']);
  });

  it('неизвестный игрок — белый', () => {
    expect(regionColors(fakeRegions({ '0,0:c': { ghost: 1 } }), '0,0:c', players)).toEqual(['#ffffff']);
  });
});

describe('computeRegionHighlights', () => {
  it.each([
    { expansions: [], showRegions: true, visible: false },
    { expansions: ['farmers'], showRegions: true, visible: true },
    { expansions: ['farmers'], showRegions: false, visible: false },
    { expansions: ['abbots'], showRegions: true, visible: false },
    { expansions: ['farmers', 'abbots'], showRegions: true, visible: true },
    { expansions: ['farmers', 'abbots'], showRegions: false, visible: false },
  ])('штриховка $expansions при настройке $showRegions', ({ expansions, showRegions, visible }) => {
    expect(selectFieldHighlights({ content: resolveGameContent({ expansions }), showRegions })).toBe(visible);
  });

  const base: HighlightInput = {
    board: new Map([
      ['0,0', tile(0, 0, [feature('city1', 'city'), feature('road1', 'road')])],
      ['1,0', tile(1, 0, [feature('city1', 'city')])],
    ]),
    regionManager: fakeRegions({ '0,0:city1': { a: 1 }, '1,0:city1': { a: 1 }, '0,0:road1': { b: 1 } }),
    players,
    visibleFeatureTypes: ['city', 'road'],
    showFieldHighlights: true,
    previewTile: null,
    skipTileKey: null,
  };

  it('подсвечивает только фичи с владельцем, по тайлам', () => {
    const { byTile } = computeRegionHighlights(base);
    expect(byTile.get('0,0')).toEqual([
      { featureId: 'city1', colors: ['#ff5555'] },
      { featureId: 'road1', colors: ['#5555ff'] },
    ]);
    expect(byTile.get('1,0')).toEqual([{ featureId: 'city1', colors: ['#ff5555'] }]);
  });

  it('уважает visibleFeatureTypes', () => {
    const { byTile } = computeRegionHighlights({ ...base, visibleFeatureTypes: ['city'] });
    expect(byTile.get('0,0')).toEqual([{ featureId: 'city1', colors: ['#ff5555'] }]);
  });

  it('пропускает падающий тайл', () => {
    const { byTile } = computeRegionHighlights({ ...base, skipTileKey: '1,0' });
    expect(byTile.has('1,0')).toBe(false);
    expect(byTile.has('0,0')).toBe(true);
  });

  it('подсвечивает фичи тайла-превью', () => {
    const previewTile: PreviewTile = {
      tile: { id: 't', geometrySeed: 'highlight-preview:t:0', features: [feature('city1', 'city')] },
      x: 2,
      y: 0,
      rotation: 90,
      displayRotation: 90,
      validRotations: [90],
      currentRotationIndex: 0,
    };
    const regionManager = fakeRegions({ '2,0:city1': { b: 1 } });
    const { preview, byTile } = computeRegionHighlights({ ...base, regionManager, previewTile });
    expect(preview).toEqual([{ featureId: 'city1', colors: ['#5555ff'] }]);
    expect(byTile.size).toBe(0);
  });

  describe('поля с рельефом (общие меши регионов)', () => {
    const withFields: HighlightInput = {
      ...base,
      board: new Map([
        ['0,0', tile(0, 0, [feature('city1', 'city'), feature('field1', 'field')])],
        ['1,0', tile(1, 0, [feature('field1', 'field')])],
      ]),
      visibleFeatureTypes: ['city', 'field'],
      regionManager: fakeRegions({ '1,0:field1': { b: 2 }, '0,0:city1': { a: 1 } }),
    };

    it('без fieldRegions поля подсвечиваются как обычные фичи тайла', () => {
      const { byTile, fieldRegions } = computeRegionHighlights({
        ...withFields,
        regionManager: fakeRegions({ '0,0:field1': { b: 1 } }),
      });
      expect(byTile.get('0,0')).toEqual([{ featureId: 'field1', colors: ['#5555ff'] }]);
      expect(fieldRegions.size).toBe(0);
    });

    it('с fieldRegions поля тайлов пропускаются, регион получает цвета первой фичи с владельцем', () => {
      const { byTile, fieldRegions } = computeRegionHighlights({
        ...withFields,
        fieldRegions: [{ id: '0,0:field1', featureKeys: ['0,0:field1', '1,0:field1'] }],
      });
      expect(byTile.get('0,0')).toEqual([{ featureId: 'city1', colors: ['#ff5555'] }]);
      expect(byTile.has('1,0')).toBe(false);
      expect(fieldRegions.get('0,0:field1')).toEqual(['#5555ff']);
    });

    it('регион без владельца и скрытый тип полей не подсвечиваются', () => {
      const none = computeRegionHighlights({
        ...withFields,
        regionManager: fakeRegions({}),
        fieldRegions: [{ id: '0,0:field1', featureKeys: ['0,0:field1'] }],
      });
      expect(none.fieldRegions.size).toBe(0);

      const hidden = computeRegionHighlights({
        ...withFields,
        visibleFeatureTypes: ['city'],
        fieldRegions: [{ id: '0,0:field1', featureKeys: ['0,0:field1', '1,0:field1'] }],
      });
      expect(hidden.fieldRegions.size).toBe(0);
    });

    it('убирает поле с доски и из примерки, сохраняя подсветку города', () => {
      const input = {
        ...withFields,
        previewTile: {
          tile: { id: 't', geometrySeed: 'highlight-fields:t:0', features: [feature('field1', 'field'), feature('city1', 'city')] },
          x: 1, y: 0, rotation: 0, displayRotation: 0, validRotations: [0], currentRotationIndex: 0,
        },
        fieldRegions: [{ id: '0,0:field1', featureKeys: ['0,0:field1', '1,0:field1'] }],
      } satisfies HighlightInput;
      expect(computeRegionHighlights(input).preview).toContainEqual({ featureId: 'field1', colors: ['#5555ff'] });
      const hidden = computeRegionHighlights({ ...input, showFieldHighlights: false });
      expect(hidden.fieldRegions.size).toBe(0);
      expect(hidden.preview).toEqual([]);
      expect(hidden.byTile.get('0,0')).toEqual([{ featureId: 'city1', colors: ['#ff5555'] }]);
    });
  });
});
