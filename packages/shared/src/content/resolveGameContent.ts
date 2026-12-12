/** Выбирает состав партии и проверяет версии наборов на границе сети и сохранений. */
import type { GameConfig } from '../game/gameConfig';
import type { ContentRegistry } from './contentRegistry';
import { contentRegistry } from './registry';
import type { ResolvedGameContent } from './types';
import { expansionRefSchema } from './validation';

export function resolveGameContent(
  config: GameConfig,
  registry: ContentRegistry = contentRegistry,
): ResolvedGameContent {
  const selected = new Set(['base']);
  for (const id of config.expansions) {
    if (selected.has(id)) throw new Error(`Набор «${id}» уже включён в партию`);
    if (!registry.getExpansion(id)) throw new Error(`Неизвестный набор «${id}»`);
    selected.add(id);
  }

  const base = registry.getExpansion('base');
  const startTileId = base?.setup?.startTileId;
  const meeple = base?.pieces.meeple;
  if (!startTileId || meeple === undefined) throw new Error('Базовый набор не задаёт стартовый тайл или число миплов');

  const expansions = registry.getExpansions().filter(expansion => selected.has(expansion.id));
  const pieces: Record<string, number> & { meeple: number } = { meeple };
  for (const expansion of expansions) {
    if (expansion.id !== 'base' && expansion.setup) {
      throw new Error(`Набор «${expansion.id}» задаёт неподдерживаемую стартовую конфигурацию`);
    }
    for (const [piece, count] of Object.entries(expansion.pieces)) {
      if (expansion.id === 'base' && piece === 'meeple') continue;
      if (Object.prototype.hasOwnProperty.call(pieces, piece)) {
        throw new Error(`Набор «${expansion.id}» повторно задаёт количество фигурок «${piece}»`);
      }
      // Ключ типа фигурки приходит из JSON, поэтому сохраняем его как собственное свойство.
      Object.defineProperty(pieces, piece, { value: count, enumerable: true });
    }
  }

  return Object.freeze({
    expansions: Object.freeze(expansions.map(({ id, version }) => Object.freeze({ id, version }))),
    tiles: Object.freeze(expansions.flatMap(expansion => expansion.tiles)),
    pieces: Object.freeze(pieces),
    startTileId,
  });
}

export function restoreGameContent(input: unknown): ResolvedGameContent {
  const parsed = expansionRefSchema.array().safeParse(input);
  if (!parsed.success) throw new Error('Некорректный список наборов партии');
  const versions = new Map<string, string>();
  for (const { id, version } of parsed.data) {
    if (versions.has(id)) throw new Error(`Набор «${id}» повторяется в составе партии`);
    versions.set(id, version);
  }
  if (!versions.has('base')) throw new Error('В составе партии отсутствует базовый набор');
  const content = resolveGameContent({ expansions: [...versions.keys()].filter(id => id !== 'base') });
  for (const { id, version } of content.expansions) {
    if (versions.get(id) !== version) {
      throw new Error(`Несовместимая версия набора «${id}»: партия требует ${versions.get(id)}, доступна ${version}`);
    }
  }
  return content;
}
