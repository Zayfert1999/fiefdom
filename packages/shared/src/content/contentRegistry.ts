/** Строит неизменяемый индекс проверенных наборов для игры и загрузчика песочницы. */
import type { TileDefinition } from '../game/types';
import type { ExpansionDefinition } from './types';
import { parseExpansion } from './validation';

function freezeContent<T>(value: T): Readonly<T> {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) freezeContent(child);
    Object.freeze(value);
  }
  return value;
}

export function createContentRegistry(sources: readonly unknown[]) {
  const expansions = new Map<string, Readonly<ExpansionDefinition>>();
  const tiles = new Map<string, TileDefinition>();
  for (const source of sources) {
    const expansion = freezeContent(parseExpansion(source));
    if (expansions.has(expansion.id)) throw new Error(`Повторный ID набора «${expansion.id}»`);
    expansions.set(expansion.id, expansion);
    for (const tile of expansion.tiles) {
      if (tiles.has(tile.id)) throw new Error(`Набор «${expansion.id}», тайл «${tile.id}».id: повторный ID тайла`);
      tiles.set(tile.id, tile);
    }
  }
  if (!expansions.has('base')) throw new Error('В каталоге отсутствует базовый набор «base»');

  const expansionList = Object.freeze([...expansions.values()]);
  const tileList = Object.freeze([...tiles.values()]);
  return Object.freeze({
    getExpansion: (id: string) => expansions.get(id),
    getExpansions: () => expansionList,
    getTileDefinition: (id: string) => tiles.get(id),
    getTileDefinitions: () => tileList,
  });
}

export type ContentRegistry = ReturnType<typeof createContentRegistry>;
