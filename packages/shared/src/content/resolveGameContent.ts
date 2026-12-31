/** Выбирает состав партии и проверяет версии наборов на границе сети и сохранений. */
import type { GameConfig } from '../game/gameConfig';
import type { GameUnitDefinition } from '../game/unitRegistry';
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
  const units: GameUnitDefinition[] = [];
  for (const expansion of expansions) {
    if (expansion.id !== 'base' && expansion.setup) {
      throw new Error(`Набор «${expansion.id}» задаёт неподдерживаемую стартовую конфигурацию`);
    }
    for (const [id, initialCount] of Object.entries(expansion.pieces)) {
      const definition = registry.units.getUnit(id);
      if (!definition) throw new Error(`Неизвестный тип юнита «${id}»`);
      // Дополнения расширяют только определения активных юнитов этой партии.
      const extraTypes = expansions.flatMap(set => set.unitPlacementExtensions?.[id] ?? []);
      const rules = extraTypes.length ? Object.freeze({
        ...definition.rules,
        placement: Object.freeze({
          ...definition.rules.placement,
          featureTypes: Object.freeze([...new Set([...definition.rules.placement.featureTypes, ...extraTypes])]),
        }),
      }) : definition.rules;
      units.push(Object.freeze({ ...definition, rules, initialCount }));
    }
  }

  return Object.freeze({
    expansions: Object.freeze(expansions.map(({ id, version }) => Object.freeze({ id, version }))),
    tiles: Object.freeze(expansions.flatMap(expansion => expansion.tiles)),
    units: Object.freeze(units),
    scoreCategories: Object.freeze(registry.scoreCategories.filter(category => selected.has(category.expansionId))),
    gardensEnabled: selected.has('abbots'),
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
