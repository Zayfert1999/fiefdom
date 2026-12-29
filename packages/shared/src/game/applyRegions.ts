/** Фиксирует оценку регионов, очки и возврат миплов в игровой операции. */
import type { PlacedTile, Player } from './types';
import { addRegionUnitCount, type RegionManager, type RegionUnitCounts } from './regionManager';
import { findUnscoredRegionsWithMeeples, getRegionMeeples, getRegionWinners, type CompletedRegion } from './scoring';
import { returnUnits } from './unitInventory';
import { getPlacedUnits, withPlacedUnits } from './placedUnits';
import type { UnitTypeId } from './unitRegistry';
import type { ScoreCategoryDefinition, ScoreCategoryId } from './scoreCategories';

export interface PlayerRegionDelta {
  score: number;
  pointsByCategory: Map<ScoreCategoryId, number>;
  unitsReturned: Map<UnitTypeId, number>;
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
      d = { score: 0, pointsByCategory: new Map(), unitsReturned: new Map() };
      deltas.set(id, d);
    }
    return d;
  };

  const visited = new Set<string>();
  for (const region of regions) {
    const root = rm.find(region.rootKey);
    const meta = root ? rm.getMetadata(root) : undefined;
    if (!root || !meta || meta.isScored || visited.has(root)) continue;
    visited.add(root);

    // Снимок для анимации может устареть. Для удаления и возврата используем одну
    // проекцию текущей доски. Несогласованность с DSU обнаруживаем до любой оценки.
    const meeples = getRegionMeeples(board, meta);
    const counts: RegionUnitCounts = new Map();
    for (const { playerId, unitType } of meeples) addRegionUnitCount(counts, unitType, playerId);
    if (counts.size !== meta.unitCounts.size || [...counts].some(([type, owners]) => {
      const expected = meta.unitCounts.get(type);
      return expected?.size !== owners.size || [...owners].some(([id, count]) => expected.get(id) !== count);
    })) {
      throw new Error(`Юниты региона ${root} не согласованы с доской`);
    }

    settled.push({
      ...region, rootKey: root, winners: getRegionWinners(rm.getMajorityWeights(counts)),
      meeples: meeples.filter(({ unitType }) => rm.getUnitRules(unitType).returnsOnScoring),
    });
  }

  for (const region of settled) {
    const category = region.category ?? region.type;
    for (const winnerId of region.winners) {
      const d = deltaOf(winnerId);
      d.score += region.points;
      d.pointsByCategory.set(category, (d.pointsByCategory.get(category) ?? 0) + region.points);
    }
    for (const { playerId, unitType } of region.meeples) {
      const returns = deltaOf(playerId).unitsReturned;
      returns.set(unitType, (returns.get(unitType) ?? 0) + 1);
    }
  }

  // Сначала проверяем лимиты всего возврата, затем снимаем фигуры и отмечаем оценку.
  const nextPlayers = deltas.size ? applyDeltasToPlayers(players, deltas) : players;
  for (const region of settled) {
    for (const { tileKey, unitId } of region.meeples) {
      const tile = board.get(tileKey)!;
      board.set(tileKey, withPlacedUnits(tile, getPlacedUnits(tile).filter(unit => unit.id !== unitId)));
    }
    rm.markScored(region.rootKey, region.points, region.isComplete);
  }

  return { players: nextPlayers, deltas, regions: settled };
}

/** Иммутабельно применяет дельты к списку игроков (для рабочего снимка игры) */
function applyDeltasToPlayers(
  players: Player[],
  deltas: Map<string, PlayerRegionDelta>
): Player[] {
  return players.map(p => {
    const d = deltas.get(p.id);
    if (!d) return p;
    let inventory = p.inventory;
    for (const [type, count] of d.unitsReturned) inventory = returnUnits(inventory, type, count);
    const pointsByCategory = { ...p.pointsByCategory };
    for (const [id, points] of d.pointsByCategory) {
      if (!Object.prototype.hasOwnProperty.call(pointsByCategory, id)) {
        throw new Error(`Категория очков «${id}» отсутствует в составе партии`);
      }
      pointsByCategory[id] += points;
    }
    return {
      ...p,
      score: p.score + d.score,
      inventory,
      pointsByCategory,
    };
  });
}

/** Финальный расчёт использует тот же механизм оценки и возврата миплов. */
export function finalizeRegions(
  board: Map<string, PlacedTile>,
  rm: RegionManager,
  players: Player[],
  scoreCategories: readonly ScoreCategoryDefinition[],
) {
  const nextBoard = new Map(board);
  const nextRM = rm.clone();
  const candidates = findUnscoredRegionsWithMeeples(nextBoard, nextRM, new Set(scoreCategories.map(({ id }) => id)));
  const settled = settleRegions(nextBoard, nextRM, players, candidates);
  return { ...settled, board: nextBoard, regionManager: nextRM };
}
