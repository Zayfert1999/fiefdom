// packages/shared/src/game/deck.ts
// Создание и перемешивание колоды для клиента и сервера.
// Готовый порядок определяет постоянное зерно геометрии каждого экземпляра.

import type { TileDefinition, TileInstance, PlacedTile } from './types';
import { createDeckRandom } from '../prng/seedRandom';
import { hasValidPlacement } from './tileUtils';

export type GeometrySeedDeriver = (instanceSeed: string) => string;

/**
 * Создаёт перемешанную колоду из состава партии.
 *
 * @param seed Строка-зерно для детерминированного перемешивания (sfc32, 128 бит).
 * @param deriveGeometrySeed Преобразование зерна экземпляра перед передачей клиентам.
 * @returns Перемешанный массив тайлов (включая тайл, который станет стартовым)
 */
export function createDeck(
  definitions: readonly TileDefinition[],
  seed: string,
  deriveGeometrySeed: GeometrySeedDeriver,
): TileInstance[] {
  const deck: TileDefinition[] = [];

  for (const def of definitions) {
    for (let i = 0; i < def.quantity; i++) {
      deck.push(def);
    }
  }

  const random = createDeckRandom(seed);

  // Fisher-Yates
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }

  // Индекс фиксируется после тасовки, до изъятия стартового тайла. Вычисление
  // зерна геометрии не расходует значения генератора колоды.
  return deck.map((tile, index) => ({
    id: tile.id,
    features: tile.features,
    geometrySeed: deriveGeometrySeed(`${seed}:${tile.id}:${index}`),
  }));
}

/**
 * Достаёт из перемешанной колоды первый экземпляр стартового тайла партии.
 *
 * @returns стартовый тайл и колода БЕЗ него (исходный массив не мутируется)
 */
export function takeStartTile(deck: readonly TileInstance[], startTileId: string): { startTile: TileInstance; deck: TileInstance[] } {
  const index = deck.findIndex(tile => tile.id === startTileId);
  if (index < 0) throw new Error(`В колоде нет стартового тайла «${startTileId}»`);
  const rest = deck.slice();
  const [startTile] = rest.splice(index, 1);
  return { startTile, deck: rest };
}

/**
 * 🌟 Ищет играбельный тайл в колоде (сверху вниз, т.е. с конца массива).
 *
 * Неиграбельные тайлы НЕ перемешиваются обратно и не теряются: остаются на своих
 * местах и могут стать играбельными позже, когда доска изменится.
 * Поиск детерминирован и всегда просматривает ВСЕ тайлы колоды — «ложного» конца
 * игры при наличии играбельного тайла быть не может.
 *
 * Используется и клиентом (локальная игра), и сервером (сетевая игра).
 *
 * @returns Найденный тайл и колода без него, либо drawnTile = null, если
 *          в колоде нет ни одного играбельного тайла (→ конец игры)
 */
export function drawPlayableTile(
  deck: TileInstance[],
  board: Map<string, PlacedTile>
): { drawnTile: TileInstance | null; newDeck: TileInstance[] } {
  for (let i = deck.length - 1; i >= 0; i--) {
    if (hasValidPlacement(deck[i], board)) {
      const newDeck = deck.slice();
      const [drawnTile] = newDeck.splice(i, 1);
      return { drawnTile, newDeck };
    }
  }
  return { drawnTile: null, newDeck: deck };
}
