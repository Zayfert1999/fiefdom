/** Декларативный каталог наборов и состав контента, зафиксированный для партии. */
import type { TileDefinition } from '../game/types';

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
}

export interface ResolvedGameContent {
  readonly expansions: readonly Readonly<ExpansionRef>[];
  readonly tiles: readonly TileDefinition[];
  readonly pieces: Readonly<Record<string, number> & { meeple: number }>;
  readonly startTileId: string;
}
