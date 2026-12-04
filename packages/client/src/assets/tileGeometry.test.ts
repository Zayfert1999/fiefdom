/** Проверяет общий доступ к кэшу экземпляров и публикацию метаданных GLB. */
import { getTileDefinition } from '@fiefdom/shared/content/tileData';
import { expect, it, vi } from 'vitest';
import { getTileBundle } from '@/geometry/cache/geometryBundleCache';
import { GEOMETRY_PARAMS } from '@/geometry/config/loadedGeometryParams';
import { monasteryModel } from '@/geometry/monasteryModel.fixture';
import { clearGameTileBundles, getBundle, setMonasteryModelMetadata } from './tileGeometry';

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
