/** Управление связными игровыми регионами через систему непересекающихся множеств. */
import type { RegionType } from './types';
import { unitRegistry, type UnitRegistry, type UnitTypeId } from './unitRegistry';
import type { SerializedRegionManager, SerializedRegionMetadata, } from '../serialization/serialization';

export type FeatureKey = string;
export type RegionUnitCounts = Map<UnitTypeId, Map<string, number>>;

export interface RegionMetadata {
  type: RegionType;
  owners: Set<string>; // ID игроков (всех, кто когда-либо ставил мипла)
  segments: number; // Количество тайлов/сегментов
  hasShield: boolean;
  featureKeys: Set<FeatureKey>; // Все ключи фич, входящих в регион
  unitCounts: RegionUnitCounts;
  scoredUnitCounts: RegionUnitCounts;
  isScored: boolean;
  isComplete: boolean; // Пометка, завершён ли регион
  points: number;      // Очки, начисленные за регион
}

function cloneCounts(counts: RegionUnitCounts): RegionUnitCounts {
  return new Map([...counts].map(([unitType, owners]) => [unitType, new Map(owners)]));
}

export function addRegionUnitCount(counts: RegionUnitCounts, unitType: UnitTypeId, playerId: string, count = 1): void {
  const owners = counts.get(unitType) ?? new Map<string, number>();
  owners.set(playerId, (owners.get(playerId) ?? 0) + count);
  counts.set(unitType, owners);
}

function serializeCounts(counts: RegionUnitCounts) {
  return Object.fromEntries([...counts].map(([type, owners]) => [type, Object.fromEntries(owners)]));
}

function readCounts(counts: SerializedRegionMetadata['unitCounts']): RegionUnitCounts {
  return new Map(Object.entries(counts).map(([type, owners]) => [type, new Map(Object.entries(owners))]));
}

export class RegionManager {
  constructor(private readonly units: UnitRegistry = unitRegistry) {}
  private parent = new Map<FeatureKey, FeatureKey>();
  private metadata = new Map<FeatureKey, RegionMetadata>();

  makeSet(key: FeatureKey, type: RegionType, hasShield: boolean = false) {
    if (this.parent.has(key)) return;
    this.parent.set(key, key);
    this.metadata.set(key, {
      type,
      owners: new Set<string>(),
      segments: 1,
      hasShield,
      featureKeys: new Set([key]),
      unitCounts: new Map(),
      scoredUnitCounts: new Map(),
      isScored: false,
      isComplete: false,
      points: 0,
    });
  }

  find(key: FeatureKey): FeatureKey | undefined {
    if (!this.parent.has(key)) return undefined;
    let root = key;
    while (root !== this.parent.get(root)) {
      root = this.parent.get(root)!;
    }
    let curr = key;
    while (curr !== root) {
      const nxt = this.parent.get(curr)!;
      this.parent.set(curr, root);
      curr = nxt;
    }
    return root;
  }

  union(key1: FeatureKey, key2: FeatureKey) {
    const root1 = this.find(key1);
    const root2 = this.find(key2);
    if (!root1 || !root2 || root1 === root2) return;

    const meta1 = this.metadata.get(root1)!;
    const meta2 = this.metadata.get(root2)!;

    // Оценённые регионы закрыты для последующего объединения по правилам базовой игры.
    if (meta1.isScored || meta2.isScored || meta1.type !== meta2.type) return;
    this.parent.set(root2, root1);

    const combinedOwners = new Set([...meta1.owners, ...meta2.owners]);
    const combinedFeatureKeys = new Set([...meta1.featureKeys, ...meta2.featureKeys]);

    const combinedUnitCounts = cloneCounts(meta1.unitCounts);
    for (const [type, owners] of meta2.unitCounts) {
      for (const [playerId, count] of owners) addRegionUnitCount(combinedUnitCounts, type, playerId, count);
    }

    const newMeta: RegionMetadata = {
      type: meta1.type,
      owners: combinedOwners,
      segments: meta1.segments + meta2.segments,
      hasShield: meta1.hasShield || meta2.hasShield,
      featureKeys: combinedFeatureKeys,
      unitCounts: combinedUnitCounts,
      scoredUnitCounts: new Map(),
      isScored: false,
      isComplete: false,
      points: 0,
    };

    this.metadata.set(root1, newMeta);
    this.metadata.delete(root2);
  }

  addOwner(key: FeatureKey, playerId: string) {
    const root = this.find(key);
    if (root) {
      const meta = this.metadata.get(root)!;
      meta.owners.add(playerId);
    } else {
      console.warn(`⚠️ [RegionManager] Попытка добавить владельца к несуществующему региону: ${key}`);
    }
  }

  getUnitRules(unitType: UnitTypeId) {
    const unit = this.units.getUnit(unitType);
    if (!unit) throw new Error(`Неизвестный тип юнита «${unitType}»`);
    return unit.rules;
  }

  addUnit(key: FeatureKey, playerId: string, unitType: UnitTypeId): void {
    this.getUnitRules(unitType);
    const meta = this.getMetadata(key);
    if (!meta || meta.isScored) return;
    addRegionUnitCount(meta.unitCounts, unitType, playerId);
    meta.owners.add(playerId);
  }

  /** Блокировка размещения и вес фигурки учитываются независимо. */
  canPlaceUnit(key: FeatureKey, unitType: UnitTypeId): boolean {
    const meta = this.getMetadata(key);
    const rules = this.getUnitRules(unitType);
    return !!meta && !meta.isScored && rules.placement.featureTypes.includes(meta.type) &&
      (!rules.placement.requiresEmptyRegion || ![...meta.unitCounts].some(([type, owners]) =>
        owners.size > 0 && this.getUnitRules(type).blocksPlacement));
  }

  getMajorityWeights(counts: RegionUnitCounts): Map<string, number> {
    const weights = new Map<string, number>();
    for (const [type, owners] of counts) {
      const weight = this.getUnitRules(type).majorityWeight;
      if (!weight) continue;
      for (const [playerId, count] of owners) {
        weights.set(playerId, (weights.get(playerId) ?? 0) + count * weight);
      }
    }
    return weights;
  }

  getFeatureOwners(featureKey: FeatureKey): string[] {
    const root = this.find(featureKey);
    if (!root) return [];
    const meta = this.metadata.get(root);
    return meta ? Array.from(meta.owners) : [];
  }

  getMetadata(featureKey: FeatureKey): RegionMetadata | undefined {
    const root = this.find(featureKey);
    if (!root) return undefined;
    return this.metadata.get(root);
  }

  /** Фиксирует оценку и переводит активных миплов в историю региона. */
  markScored(key: FeatureKey, points: number, isComplete: boolean): void {
    const meta = this.getMetadata(key);
    if (!meta || meta.isScored) return;
    meta.isScored = true;
    meta.isComplete = isComplete;
    meta.points = points;
    meta.scoredUnitCounts = meta.unitCounts;
    meta.unitCounts = cloneCounts(new Map([...meta.unitCounts].filter(([type]) => !this.getUnitRules(type).returnsOnScoring)));
  }

  /** Окружение ранее оценённого объекта меняет только его геометрический статус. */
  markComplete(key: FeatureKey): void {
    const meta = this.getMetadata(key);
    if (meta) meta.isComplete = true;
  }

  clone(): RegionManager {
    const copy = new RegionManager(this.units);
    copy.parent = new Map(this.parent);
    copy.metadata = new Map(
      Array.from(this.metadata.entries()).map(([key, meta]) => [
        key,
        {
          type: meta.type,
          hasShield: meta.hasShield,
          segments: meta.segments,
          isScored: meta.isScored,
          scoredUnitCounts: cloneCounts(meta.scoredUnitCounts),
          isComplete: meta.isComplete,
          points: meta.points,
          owners: new Set(meta.owners),
          featureKeys: new Set(meta.featureKeys),
          unitCounts: cloneCounts(meta.unitCounts),
        }
      ])
    );
    return copy;
  }

  serialize(): SerializedRegionManager {
    const parent: Record<string, string> = {};
    this.parent.forEach((value, key) => {
      parent[key] = value;
    });

    const metadata: Record<string, SerializedRegionMetadata> = {};
    this.metadata.forEach((meta, key) => {
      metadata[key] = {
        type: meta.type,
        owners: Array.from(meta.owners),
        segments: meta.segments,
        hasShield: meta.hasShield,
        featureKeys: Array.from(meta.featureKeys),
        unitCounts: serializeCounts(meta.unitCounts),
        scoredUnitCounts: serializeCounts(meta.scoredUnitCounts),
        isComplete: meta.isComplete,
        isScored: meta.isScored,
        points: meta.points,
      };
    });

    return { parent, metadata };
  }

  static deserialize(data: SerializedRegionManager, units: UnitRegistry = unitRegistry): RegionManager {
    const rm = new RegionManager(units);

    for (const [key, value] of Object.entries(data.parent) as Array<[string, string]>) {
      rm.parent.set(key, value);
    }

    for (const [key, serializedMeta] of Object.entries(data.metadata) as Array<[string, SerializedRegionMetadata]>) {
      rm.metadata.set(key, {
        type: serializedMeta.type,
        owners: new Set(serializedMeta.owners),
        segments: serializedMeta.segments,
        hasShield: serializedMeta.hasShield,
        featureKeys: new Set(serializedMeta.featureKeys),
        unitCounts: readCounts(serializedMeta.unitCounts),
        scoredUnitCounts: readCounts(serializedMeta.scoredUnitCounts),
        isScored: serializedMeta.isScored,
        isComplete: serializedMeta.isComplete,
        points: serializedMeta.points,
      });
    }

    return rm;
  }
}
