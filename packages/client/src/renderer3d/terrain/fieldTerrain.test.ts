/** Проверяет повторную генерацию поля после смены партии. */
import { expect, it } from 'vitest';
import type { PlacedTile } from '@fiefdom/shared/game/types';
import { clearGameTileBundles, getBundle } from '@/assets/tileGeometry';
import { buildFieldRegionMeshes } from '@/geometry/terrain/fieldRegions';
import { clearBoardFieldTerrain, getBoardFieldTerrain } from './fieldTerrain';

function board(geometrySeed: string) {
  const tile: PlacedTile = {
    templateId: 'tile_CFFC', x: 0, y: 0, rotation: 0, geometrySeed, features: [], derivedPorts: [],
  };
  return new Map([['0,0', tile]]);
}

it('смена зерна на той же клетке даёт свежий меш региона', () => {
  const first = getBoardFieldTerrain(board('first'), null);
  clearGameTileBundles();
  const second = getBoardFieldTerrain(board('second'), null);
  const fresh = buildFieldRegionMeshes(second.tiles!, getBundle('tile_CFFC', 'second')!.meshParams);
  expect(second.regions[0].mesh === first.regions[0].mesh).toBe(false);
  expect(second.regions).toEqual(fresh);
});

it('выход из партии очищает оба уровня кэша даже при повторном использовании доски', () => {
  const tiles = board('replay');
  const first = getBoardFieldTerrain(tiles, null);
  clearBoardFieldTerrain();
  const next = getBoardFieldTerrain(tiles, null);
  expect(next === first).toBe(false);
  expect(next.regions[0].mesh === first.regions[0].mesh).toBe(false);
  expect(next.regions).toEqual(first.regions);
});
