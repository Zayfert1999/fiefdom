/** Декларативный каталог наборов и состав контента, зафиксированный для партии. */
import type { RegionType, TileDefinition } from '../game/types';
import type { GameUnitDefinition } from '../game/unitRegistry';
import type { ScoreCategoryDefinition } from '../game/scoreCategories';

export interface ExpansionSetup {
  startTileId: string;
}

export interface ExpansionRef {
  id: string;
  version: string;
}

export interface ExpansionDefinition extends ExpansionRef {
  name: string;
  description: string;
  setup?: Readonly<ExpansionSetup>;
  pieces: Readonly<Record<string, number>>;
  tiles: readonly TileDefinition[];
  unitPlacementExtensions?: Readonly<Record<string, readonly RegionType[]>>;
}

export interface ResolvedGameContent {
  readonly expansions: readonly Readonly<ExpansionRef>[];
  readonly tiles: readonly TileDefinition[];
  readonly units: readonly GameUnitDefinition[];
  readonly scoreCategories: readonly ScoreCategoryDefinition[];
  readonly gardensEnabled: boolean;
  readonly startTileId: string;
}
