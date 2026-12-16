/** Фиксирует оценку регионов, очки и возврат миплов в игровой операции. */
import type { PlacedTile, Player } from './types';
import type { RegionManager } from './regionManager';
import { findUnscoredRegionsWithMeeples, type CompletedRegion } from './scoring';

export interface PlayerRegionDelta {
  score: number;
  pointsByCategory: Player['pointsByCategory'];
  /** Сколько миплов игрок получает обратно */
  meeplesReturned: number;
}

/** Применяет оценки к рабочим копиям доски и регионов и возвращает новых игроков. */
export function settleRegions(
  board: Map<string, PlacedTile>,
  rm: RegionManager,
  players: Player[],
  regions: readonly CompletedRegion[]
) {
  const settled: CompletedRegion[] = [];
  const deltas = new Map<string, PlayerRegionDelta>();
  const deltaOf = (id: string): PlayerRegionDelta => {
    let d = deltas.get(id);
    if (!d) {
      d = { score: 0, pointsByCategory: { road: 0, city: 0, field: 0, monastery: 0 }, meeplesReturned: 0 };
      deltas.set(id, d);
    }
    return d;
  };

  for (const region of regions) {
    const root = rm.find(region.rootKey);
    const meta = root ? rm.getMetadata(root) : undefined;
    if (!root || !meta || meta.isScored) continue;

    for (const winnerId of region.winners) {
      const d = deltaOf(winnerId);
      d.score += region.points;
      d.pointsByCategory[region.type] += region.points;
    }
    for (const [ownerId, count] of meta.meepleCounts) {
      deltaOf(ownerId).meeplesReturned += count;
    }
    for (const meeple of region.meeples) {
      const tile = board.get(meeple.tileKey);
      if (tile?.meeple?.featureId === meeple.featureId && tile.meeple.playerId === meeple.playerId) {
        board.set(meeple.tileKey, { ...tile, meeple: undefined });
      }
    }

    rm.markScored(root, region.points, region.isComplete);
    settled.push(root === region.rootKey ? region : { ...region, rootKey: root });
  }

  return { players: deltas.size ? applyDeltasToPlayers(players, deltas) : players, deltas, regions: settled };
}

/** Иммутабельно применяет дельты к списку игроков (для рабочего снимка игры) */
function applyDeltasToPlayers(
  players: Player[],
  deltas: Map<string, PlayerRegionDelta>
): Player[] {
  return players.map(p => {
    const d = deltas.get(p.id);
    if (!d) return p;
    return {
      ...p,
      score: p.score + d.score,
      meepleCount: p.meepleCount + d.meeplesReturned,
      pointsByCategory: {
        road: p.pointsByCategory.road + d.pointsByCategory.road,
        city: p.pointsByCategory.city + d.pointsByCategory.city,
        field: p.pointsByCategory.field + d.pointsByCategory.field,
        monastery: p.pointsByCategory.monastery + d.pointsByCategory.monastery,
      },
    };
  });
}

/** Финальный расчёт использует тот же механизм оценки и возврата миплов. */
export function finalizeRegions(board: Map<string, PlacedTile>, rm: RegionManager, players: Player[]) {
  const nextBoard = new Map(board);
  const nextRM = rm.clone();
  const candidates = findUnscoredRegionsWithMeeples(nextBoard, nextRM);
  const settled = settleRegions(nextBoard, nextRM, players, candidates);
  return { ...settled, board: nextBoard, regionManager: nextRM };
}
