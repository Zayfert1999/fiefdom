/** Регрессии учёта нескольких типов фигур в одном регионе. */
import { expect, it } from 'vitest';
import { getTileDefinition } from '../content/tileData';
import { settleRegions } from './applyRegions';
import { getPlacedUnits, createPlacedUnit, withPlacedUnits } from './placedUnits';
import { RegionManager } from './regionManager';
import { buildCompletedRegion, getRegionWinners } from './scoring';
import { applyTileToBoardAndRM } from './tileUtils';
import type { PlacedTile, PlacedUnit, Player } from './types';
import { createUnitInventory } from './unitInventory';
import { createUnitRegistry, unitRegistry } from './unitRegistry';

const meeple = unitRegistry.getUnit('meeple')!;
const units = createUnitRegistry([
  meeple,
  { ...meeple, id: 'large', rules: { ...meeple.rules, majorityWeight: 2 } },
  { ...meeple, id: 'marker', rules: { ...meeple.rules, majorityWeight: 0, blocksPlacement: false, returnsOnScoring: false } },
]);

it('объединяет веса, учитывает отдельно блокировку и хранит историю оценки', () => {
  const rm = new RegionManager(units);
  rm.makeSet('a', 'road');
  rm.makeSet('b', 'road');
  rm.addUnit('a', 'c', 'marker');
  expect(rm.canPlaceUnit('a', 'meeple')).toBe(true);
  expect(getRegionWinners(rm.getMajorityWeights(rm.getMetadata('a')!.unitCounts))).toEqual([]);
  rm.addUnit('a', 'a', 'meeple');
  rm.addUnit('b', 'a', 'meeple');
  rm.addUnit('b', 'b', 'large');
  rm.union('a', 'b');
  expect(rm.canPlaceUnit('a', 'meeple')).toBe(false);
  expect(getRegionWinners(rm.getMajorityWeights(rm.getMetadata('a')!.unitCounts))).toEqual(['a', 'b']);
  const clone = RegionManager.deserialize(rm.serialize(), units);
  clone.markScored('a', 2, true);
  expect(clone.getMetadata('a')!.unitCounts).toEqual(new Map([['marker', new Map([['c', 1]])]]));
  expect(getRegionWinners(clone.getMajorityWeights(clone.getMetadata('a')!.scoredUnitCounts))).toEqual(['a', 'b']);
  const completed = RegionManager.deserialize(clone.serialize(), units).getMetadata('a')!;
  expect(completed.unitCounts).toEqual(clone.getMetadata('a')!.unitCounts);
  expect(completed.scoredUnitCounts).toEqual(clone.getMetadata('a')!.scoredUnitCounts);
  expect(rm.getMetadata('a')?.isScored).toBe(false);
});

it('снимает фигуру по ID, сохраняет соседний юнит на тайле и пополняет верный запас', () => {
  const definition = getTileDefinition('tile_FFRF-M')!;
  const first = applyTileToBoardAndRM(new Map(), new RegionManager(units), definition, 0, 0, 0);
  const { newBoard: board, newRM: rm } = applyTileToBoardAndRM(first.newBoard, first.newRM, definition, 0, 1, 180);
  const tile = board.get('0,0')!;
  const basePlacement = { playerId: 'a', featureId: 'road_s', color: '#334455', x: 50, y: 50 };
  const large: PlacedUnit = { ...basePlacement, id: 'large-1', unitType: 'large' };
  const marker: PlacedUnit = { ...basePlacement, id: 'marker-1', unitType: 'marker' };
  board.set('0,0', withPlacedUnits(tile, [large, marker]));
  rm.addUnit('0,0:road_s', 'a', 'large');
  rm.addUnit('0,0:road_s', 'a', 'marker');
  const player: Player = {
    id: 'a', name: 'Аня', color: '#334455', score: 0, pointsByCategory: { road: 0, city: 0, monastery: 0, field: 0 },
    inventory: createUnitInventory([{ id: 'large', initialCount: 1 }, { id: 'marker', initialCount: 1 }], { large: 0, marker: 0 }),
  };
  const event = buildCompletedRegion(board, rm, '0,0:road_s')!;
  const result = settleRegions(board, rm, [player], [event]);
  expect(result.regions[0].meeples.map(unit => unit.unitId)).toEqual([large.id]);
  expect(getPlacedUnits(board.get('0,0'))).toEqual([marker]);
  expect(result.players[0]).toMatchObject({ score: 2, inventory: { large: { available: 1 }, marker: { available: 0 } } });
});

it('стабильный ID учитывает тип фигурки для одной и той же цели', () => {
  const meeple = { playerId: 'a', featureId: 'road_s', color: '#334455', x: 50, y: 50 };
  const tile: PlacedTile = { templateId: 'tile_FFRF-M', x: 0, y: 0, rotation: 0, features: [], derivedPorts: [] };
  const [normal, large] = ['meeple', 'large'].map(type => createPlacedUnit(meeple, type));
  expect(normal.id).toBe(createPlacedUnit(meeple, 'meeple').id);
  expect(normal.id).not.toBe(large.id);
  expect(getPlacedUnits(withPlacedUnits(tile, [normal, large]))).toEqual([normal, large]);
  expect(() => withPlacedUnits(tile, [normal, normal])).toThrow(/Повторный ID/);
});
