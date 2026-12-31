/** Проверяет общий доступ к кэшу экземпляров и публикацию метаданных GLB. */
import { getTileDefinition } from '@fiefdom/shared/content/tileData';
import { expect, it, vi } from 'vitest';
import { getTileBundle } from '@/geometry/cache/geometryBundleCache';
import { GEOMETRY_PARAMS } from '@/geometry/config/loadedGeometryParams';
import { monasteryModel } from '@/geometry/monasteryModel.fixture';
import { parseRenderParams, RENDER_PARAMS } from '@/renderer3d/config/renderParams';
import { clearGameTileBundles, getBundle, getTemplateBundle, setGardenModelBounds, setMonasteryModelMetadata } from './tileGeometry';

it('переиспользует бандл экземпляра и повторяет запрос после загрузки GLB', () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const id = 'tile_FFRF-M';
  const seed = 'monastery-instance-1';
  try {
    expect(getBundle(id, seed)).toBeNull();
    expect(error).toHaveBeenCalledTimes(1);

    setMonasteryModelMetadata(monasteryModel);
    const first = getBundle(id, seed);
    const tile = { ...getTileDefinition(id)!, geometrySeed: seed };
    expect(first?.geometry.monastery).toBeDefined();
    expect(first).toBe(getTileBundle(tile, GEOMETRY_PARAMS, monasteryModel));

    const second = getBundle(id, 'monastery-instance-2');
    expect(second?.geometry.monastery).toBeDefined();
    expect(second?.geometrySeed).not.toBe(first?.geometrySeed);
  } finally {
    error.mockRestore();
    clearGameTileBundles();
  }
});

it('различает каталожный шаблон и экземпляр с обязательным зерном', () => {
  const id = 'tile_CCFC';
  expect(getBundle(id, undefined)).toBeNull();
  expect(getTemplateBundle(id)?.geometrySeed).toBe(id);
  const bundle = getBundle(id, 'game-instance');
  expect(bundle?.geometrySeed).toBe('game-instance');
  expect(bundle).not.toBe(getTemplateBundle(id));
});

it('строит и кеширует сад по опубликованным габаритам модели', () => {
  const id = 'tile_RFRF-G';
  const tile = getTileDefinition(id)!;
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  try {
    expect(getTemplateBundle(id)).toBeNull();
    const bounds = { min: [-0.12, -0.02, -0.14], max: [0.15, 0.1, 0.17] } as const;
    setGardenModelBounds(bounds);
    const bundle = getTemplateBundle(id)!;
    expect(bundle).toBe(getTileBundle({ ...tile, geometrySeed: id }, GEOMETRY_PARAMS, undefined, bounds));
    const { x, y } = tile.garden!.position;
    expect(bundle.geometry.garden!.footprint[0][0]).toEqual([
      x + bounds.min[0] * bundle.geometry.garden!.worldScale,
      y + bounds.min[2] * bundle.geometry.garden!.worldScale,
    ]);
    setGardenModelBounds({ ...bounds, min: [-0.19, -0.02, -0.14] });
    expect(getTemplateBundle(id)).not.toBe(bundle);
  } finally {
    error.mockRestore();
    clearGameTileBundles();
  }
});

it('сохраняет геометрический бандл при применении настроек рендера', () => {
  const id = 'tile_RFRF';
  const before = getBundle(id, 'game-instance');
  const { effects } = RENDER_PARAMS;
  const next = parseRenderParams({
    ...RENDER_PARAMS,
    effects: { ...effects, completion: { ...effects.completion, road: { ...effects.completion.road, wave: false } } },
  }).params;
  expect(next.effects.completion.road.wave).toBe(false);
  expect(before).not.toBeNull();
  expect(getBundle(id, 'game-instance')).toBe(before);
});
