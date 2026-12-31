/** Регрессии отображения дорожных регионов после оценки. */
/** Проверяет замыкание в игре и песочнице, посадку столбиков и восстановление цветов. */
import { describe, expect, it } from 'vitest';
import { getTileDefinition } from '@fiefdom/shared/content/tileData';
import { createPlacedUnit } from '@fiefdom/shared/game/placedUnits';
import { RegionManager } from '@fiefdom/shared/game/regionManager';
import { createUnitRegistry, unitRegistry } from '@fiefdom/shared/game/unitRegistry';
import { findCompletedRegionsOnTile } from '@fiefdom/shared/game/scoring';
import { settleRegions } from '@fiefdom/shared/game/applyRegions';
import { applyTileToBoardAndRM } from '@fiefdom/shared/game/tileUtils';
import type { PlacedTile } from '@fiefdom/shared/game/types';
import { GEOMETRY_PARAMS } from '@/geometry/config/loadedGeometryParams';
import { getBundle, getTemplateBundle } from '@/assets/tileGeometry';
import { getBoardRoads, buildRoadRegionVisuals, collectRoadRegions } from './boardRoads';

const preview = (board: Map<string, PlacedTile>, manager: RegionManager) =>
  collectRoadRegions(board, manager, tile => getBundle(tile.templateId, tile.geometrySeed), { preview: true });

function roadBoard(registry = unitRegistry) {
  const junctionDefinition = getTileDefinition('tile_FRRR')!;
  const junction = { ...junctionDefinition, geometrySeed: 'tile_FRRR' };
  const straight = { ...getTileDefinition('tile_RFRF')!, geometrySeed: 'tile_RFRF' };
  const first = applyTileToBoardAndRM(new Map<string, PlacedTile>(), new RegionManager(registry), junction, 0, -1, 0);
  const second = applyTileToBoardAndRM(first.newBoard, first.newRM, junction, 0, 1, 180);
  const { newBoard: board, newRM: manager } = applyTileToBoardAndRM(second.newBoard, second.newRM, straight, 0, 0, 0);
  const source = board.get('0,0')!;
  const road = source.features.find(feature => feature.type === 'road')!;
  return { board, manager, source, key: `0,0:${road.id}` };
}

describe('слой завершённых дорог', () => {
  it('сохраняет бордюры площади и исключает все открытые подходы даже в песочнице', () => {
    const junction = getTileDefinition('tile_FRRR')!;
    const { newBoard, newRM } = applyTileToBoardAndRM(new Map(), new RegionManager(), junction, 0, 0, 0);
    expect(preview(newBoard, newRM)).toEqual([]);
    expect(getTemplateBundle(junction.id)?.mesh.junctionCurbs?.stats.triangles).toBeGreaterThan(0);
  });

  it('в песочнице показывает замкнутый подход без подсчёта очков отдельно от открытых дорог тайла', () => {
    const { board, manager, key } = roadBoard();
    expect(manager.getMetadata(key)?.isComplete).toBe(false);
    const roads = preview(board, manager);
    expect(roads).toHaveLength(1);
    expect(roads[0].rootKey).toBe(manager.find(key));
    expect(roads[0].featureKeys.filter(feature => feature.startsWith('0,-1:'))).toHaveLength(1);
    expect(roads[0].featureKeys).toHaveLength(3);
  });

  it('считает кольцевую дорогу замкнутой в песочнице', () => {
    const bend = { ...getTileDefinition('tile_FRRF')!, geometrySeed: 'tile_FRRF' };
    let board = new Map<string, PlacedTile>();
    let manager = new RegionManager();
    for (const [x, y, rotation] of [[0, 0, 0], [1, 0, 90], [1, 1, 180], [0, 1, 270]] as const) {
      const { newBoard, newRM } = applyTileToBoardAndRM(board, manager, bend, x, y, rotation);
      board = newBoard;
      manager = newRM;
    }
    const roads = preview(board, manager);
    expect(roads).toHaveLength(1);
    expect(roads[0].segments).toHaveLength(4);
    expect(manager.getMetadata(roads[0].rootKey)?.isComplete).toBe(false);
  });

  it('показывает только замкнутые подходы, даже когда открытому региону начислили очки', () => {
    const { board, manager, source } = roadBoard();
    expect(getBoardRoads(board, manager)).toEqual([]);
    const events = findCompletedRegionsOnTile(board, manager, source);
    expect(events).toHaveLength(1);
    expect(events[0].closingTileKey).toBe('0,0');
    const afterScore = manager.clone();
    settleRegions(board, afterScore, [], events);
    const adjacent = board.get('0,-1')!.features.find(feature => feature.type === 'road' && feature.ports.includes(4))!;
    afterScore.markScored(`0,-1:${adjacent.id}`, 1, false);
    const [closed, ...extra] = getBoardRoads(board, afterScore);
    expect(extra).toEqual([]);
    expect(closed.segments.map(segment => segment.tileKey).sort()).toEqual(['0,-1', '0,0', '0,1']);
    const neutral = buildRoadRegionVisuals(closed.segments, closed.winners.length, GEOMETRY_PARAMS.roadBollards);
    expect(neutral.stones.length).toBeGreaterThan(0);
    expect(neutral.bollards).toHaveLength(0);
    expect(getBoardRoads(new Map(board), afterScore.clone())[0]).toBe(closed);
  });

  it('после реконнекта ставит столбики обоих победителей в камни без разрыва кладки', () => {
    const { board, manager, source, key } = roadBoard();
    const [first, second] = manager.getMetadata(key)!.featureKeys;
    for (const [featureKey, id] of [[first, 'p2'], [second, 'p1']]) {
      const [tileKey, featureId] = featureKey.split(':');
      const tile = board.get(tileKey)!;
      board.set(tileKey, { ...tile, units: [createPlacedUnit({ playerId: id, featureId, color: '#000', x: 0, y: 0 }, 'meeple')] });
      manager.addOwner(featureKey, id);
      manager.addUnit(featureKey, id, 'meeple');
    }
    settleRegions(board, manager, [], findCompletedRegionsOnTile(board, manager, source));
    const [closed] = getBoardRoads(board, RegionManager.deserialize(manager.serialize()));
    expect(closed.winners).toEqual(['p1', 'p2']);
    const colors = ['#ec3131', '#376dfa'];
    const owned = buildRoadRegionVisuals(closed.segments, colors.length, GEOMETRY_PARAMS.roadBollards);
    expect(new Set(owned.bollards.map(site => colors[site.ownerIndex]))).toEqual(new Set(colors));
    const count = closed.segments.reduce((sum, segment) => sum + segment.segment.blocks.length, 0);
    expect(owned.stones).toHaveLength(count);
    for (const bollard of owned.bollards) {
      const stone = owned.stones[bollard.stoneIndex];
      expect(stone.block).toBe(bollard.block);
      expect(stone.depth).toBe(bollard.depth);
      expect(bollard.y).toBeLessThan(stone.block.top);
      expect(bollard.y).toBeGreaterThan(stone.block.base);
      expect(bollard.y + bollard.height - stone.depth).toBeLessThan(stone.block.floor);
    }
  });

  it('сохраняет отдельные события для трёх дорожных регионов, замкнутых одним тайлом', () => {
    const junction = { ...getTileDefinition('tile_RRRR')!, geometrySeed: 'tile_RRRR' };
    let board = new Map<string, PlacedTile>();
    let manager = new RegionManager();
    for (const [x, y] of [[-1, 0], [1, 0], [0, 1], [0, 0]]) {
      const { newBoard, newRM } = applyTileToBoardAndRM(board, manager, junction, x, y, 0);
      board = newBoard;
      manager = newRM;
    }
    const events = findCompletedRegionsOnTile(board, manager, board.get('0,0')!);
    expect(events).toHaveLength(3);
    expect(events.every(event => event.closingTileKey === '0,0' && event.featureKeys.length === 2)).toBe(true);
    settleRegions(board, manager, [], events);
    expect(getBoardRoads(board, manager).map(road => road.rootKey).sort()).toEqual(events.map(event => event.rootKey).sort());
  });

  it('восстанавливает цвет дороги по весу фигурок всех типов', () => {
    const meeple = unitRegistry.getUnit('meeple')!;
    const registry = createUnitRegistry([meeple, { ...meeple, id: 'large', rules: { ...meeple.rules, majorityWeight: 2 } }]);
    const { board, manager, key } = roadBoard(registry);
    manager.addUnit(key, 'p1', 'meeple');
    manager.addUnit(key, 'p2', 'large');
    manager.markScored(key, 3, true);
    const [closed] = getBoardRoads(board, RegionManager.deserialize(manager.serialize(), registry));
    expect(closed.winners).toEqual(['p2']);
  });
});
