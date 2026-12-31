/** Форматы снимков регионов и игровой доски на границе клиента и сервера. */
import type { ExpansionRef, ResolvedGameContent } from '../content/types';
import { GARDEN_REGION_ID, type Player, type PlacedTile, type Spot, type TileInstance, type RegionType } from '../game/types';
import { createUnitRegistry, type GameUnitDefinition } from '../game/unitRegistry';
import { RegionManager } from '../game/regionManager';
import { createUnitInventory, serializeUnitCounts, type UnitCounts } from '../game/unitInventory';
import { getPlacedUnits, withPlacedUnits } from '../game/placedUnits';
import { baseScoreCategories, restoreScoreBreakdown, type ScoreCategoryDefinition } from '../game/scoreCategories';

export interface SerializedPlayer extends Omit<Player, 'inventory'> {
  inventory: UnitCounts;
}

export function serializePlayer({ inventory, ...player }: Player): SerializedPlayer {
  return { ...player, inventory: serializeUnitCounts(inventory) };
}

export function deserializePlayer(
  { inventory, ...player }: SerializedPlayer,
  units: readonly GameUnitDefinition[],
  categories: readonly ScoreCategoryDefinition[] = baseScoreCategories,
): Player {
  if (!inventory || typeof inventory !== 'object' || Array.isArray(inventory)) {
    throw new Error('Некорректный инвентарь игрока');
  }
  return {
    ...player,
    inventory: createUnitInventory(units, inventory),
    pointsByCategory: restoreScoreBreakdown(player.pointsByCategory, categories),
  };
}

export interface SerializedRegionManager {
  parent: Record<string, string>;
  metadata: Record<string, SerializedRegionMetadata>;
}

export interface SerializedRegionMetadata {
  type: RegionType;
  owners: string[];              // Set → Array
  segments: number;
  hasShield: boolean;
  featureKeys: string[];         // Set → Array
  unitCounts: Record<string, Record<string, number>>;
  scoredUnitCounts: Record<string, Record<string, number>>;
  isComplete: boolean;
  isScored: boolean;
  points: number;
}

export interface SerializedGameState {
  gameId: string;
  turnId: number;
  revision: number;
  turnOpen: boolean;
  clock: ClockState | null;
  timedOutPlayerIds: string[];
  board: Record<string, PlacedTile>;
  regionManager: SerializedRegionManager;
  players: SerializedPlayer[];
  expansions: ExpansionRef[];
  currentTurn: number;
  phase: 'lobby' | 'playing' | 'gameOver';
  drawnTile: TileInstance | null;
  totalTiles: number;
  /** Сколько тайлов осталось в колоде (число публично, сама колода — нет) */
  deckCount: number;
  lastPlacedTiles: Record<string, { x: number; y: number; color: string }>;
}
export interface ClockState {
  banksMs: Record<string, number>;
  activePlayerId: string | null;
}

/** Собирает доску для сети и сохранений по одному контракту активного каталога. */
export function restoreBoardState(
  snapshot: Pick<SerializedGameState, 'board' | 'regionManager' | 'drawnTile'> & { deck?: readonly TileInstance[] },
  content: ResolvedGameContent,
) {
  const templates = new Map(content.tiles.map(tile => [tile.id, tile]));
  const units = createUnitRegistry(content.units);
  const gardenRoots = new Set(Object.entries(snapshot.regionManager.metadata)
    .filter(([, region]) => region.type === 'garden').map(([key]) => key));
  const validateTile = (id: string, seed: string | undefined, center: Spot | undefined) => {
    const template = templates.get(id);
    if (!template) throw new Error(`Тайл «${id}» отсутствует в составе партии`);
    if (typeof seed !== 'string' || !seed.length) throw new Error(`Тайл «${id}» содержит некорректное зерно геометрии`);
    const expected = content.gardensEnabled ? template.garden?.position : undefined;
    if (expected ? !center || center.x !== expected.x || center.y !== expected.y : center !== undefined) {
      throw new Error(`Центр сада тайла «${id}» не соответствует составу партии`);
    }
  };
  const board = new Map(Object.entries(snapshot.board).map(([key, serializedTile]) => {
    const tile = serializedTile.units ? withPlacedUnits(serializedTile, serializedTile.units) : serializedTile;
    validateTile(tile.templateId, tile.geometrySeed, tile.gardenCenter);
    if (tile.gardenCenter) {
      const root = `${key}:${GARDEN_REGION_ID}`;
      const region = snapshot.regionManager.metadata[root];
      if (!gardenRoots.delete(root) || snapshot.regionManager.parent[root] !== root ||
          region?.featureKeys.length !== 1 || region.featureKeys[0] !== root) {
        throw new Error(`Некорректный регион сада в клетке ${key}`);
      }
    }
    for (const unit of getPlacedUnits(tile)) {
      const definition = units.getUnit(unit.unitType);
      const target = tile.gardenCenter && unit.featureId === GARDEN_REGION_ID
        ? 'garden' : tile.features.find(feature => feature.id === unit.featureId)?.type;
      if (!target || !definition?.rules.placement.featureTypes.includes(target)) {
        throw new Error(`Некорректная цель фигурки «${unit.unitType}» в клетке ${key}`);
      }
    }
    return [key, tile] as const;
  }));
  if (gardenRoots.size) throw new Error('В снимке есть регион сада без тайла');
  for (const tile of snapshot.deck ?? []) validateTile(tile.id, tile.geometrySeed, tile.gardenCenter);
  if (snapshot.drawnTile) validateTile(snapshot.drawnTile.id, snapshot.drawnTile.geometrySeed, snapshot.drawnTile.gardenCenter);
  return { board, regionManager: RegionManager.deserialize(snapshot.regionManager, units) };
}
