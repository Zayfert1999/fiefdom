/** Проверяет отбор дорожных регионов, посадку столбиков в кладку и восстановление цветов. */
import { describe, expect, it } from 'vitest';
import { getTileDefinition } from '@fiefdom/shared/content/tileData';
import { RegionManager } from '@fiefdom/shared/game/regionManager';
import { findCompletedRegionsOnTile } from '@fiefdom/shared/game/scoring';
import { settleRegions } from '@fiefdom/shared/game/applyRegions';
import { applyTileToBoardAndRM } from '@fiefdom/shared/game/tileUtils';
import type { PlacedTile } from '@fiefdom/shared/game/types';
import { GEOMETRY_PARAMS } from '@/geometry/config/loadedGeometryParams';
import { getBoardRoads, buildRoadRegionVisuals } from './boardRoads';

function roadBoard() {
  const junction = getTileDefinition('tile_FRRR')!;
  const straight = getTileDefinition('tile_RFRF')!;
  const first = applyTileToBoardAndRM(new Map<string, PlacedTile>(), new RegionManager(), junction, 0, -1, 0);
  const second = applyTileToBoardAndRM(first.newBoard, first.newRM, junction, 0, 1, 180);
  const { newBoard: board, newRM: manager } = applyTileToBoardAndRM(second.newBoard, second.newRM, straight, 0, 0, 0);
  const source = board.get('0,0')!;
  const road = source.features.find(feature => feature.type === 'road')!;
  return { board, manager, source, key: `0,0:${road.id}` };
}

describe('слой завершённых дорог', () => {
  it('показывает только замкнутые подходы, даже когда открытому региону начислили очки', () => {
    const { board, manager, source } = roadBoard();
    expect(getBoardRoads(board, manager)).toEqual([]);
    const events = findCompletedRegionsOnTile(board, manager, source);
    expect(events).toHaveLength(1);
    expect(events[0].closingTileKey).toBe('0,0');
    const afterScore = manager.clone();
    settleRegions(afterScore, events);
    const adjacent = board.get('0,-1')!.features.find(feature => feature.type === 'road' && feature.ports.includes(4))!;
    afterScore.markComplete(`0,-1:${adjacent.id}`, 1);
    const [closed, ...extra] = getBoardRoads(board, afterScore);
    expect(extra).toEqual([]);
    expect(closed.segments.map(segment => segment.tileKey).sort()).toEqual(['0,-1', '0,0', '0,1']);
    const neutral = buildRoadRegionVisuals(closed.segments, closed.winners, GEOMETRY_PARAMS.roadBollards);
    expect(neutral.stones.length).toBeGreaterThan(0);
    expect(neutral.bollards).toHaveLength(0);
    expect(getBoardRoads(new Map(board), afterScore.clone())[0]).toBe(closed);
  });

  it('после реконнекта ставит столбики обоих победителей в камни без разрыва кладки', () => {
    const { board, manager, source, key } = roadBoard();
    for (const id of ['p2', 'p1']) {
      manager.addOwner(key, id);
      manager.addMeeple(key, id);
    }
    settleRegions(manager, findCompletedRegionsOnTile(board, manager, source));
    const [closed] = getBoardRoads(board, RegionManager.deserialize(manager.serialize()));
    expect(closed.winners).toEqual(['p1', 'p2']);
    const colors = ['#ec3131', '#376dfa'];
    const owned = buildRoadRegionVisuals(closed.segments, colors, GEOMETRY_PARAMS.roadBollards);
    expect(new Set(owned.bollards.map(site => site.color))).toEqual(new Set(colors));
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
    const junction = getTileDefinition('tile_RRRR')!;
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
    settleRegions(manager, events);
    expect(getBoardRoads(board, manager).map(road => road.rootKey).sort()).toEqual(events.map(event => event.rootKey).sort());
  });
});
