/** Игровые определения фигурок. Количество каждого типа задаёт набор контента. */
import type { RegionType } from './types';

export type UnitTypeId = string;

export interface UnitRules {
  readonly placement: {
    readonly featureTypes: readonly RegionType[];
    readonly requiresEmptyRegion: boolean;
  };
  readonly blocksPlacement: boolean;
  readonly majorityWeight: number;
  readonly returnsOnScoring: boolean;
  readonly recallFeatureTypes?: readonly RegionType[];
}

export interface UnitDefinition {
  readonly id: UnitTypeId;
  readonly expansionId: string;
  readonly rules: UnitRules;
}

export interface GameUnitDefinition extends UnitDefinition {
  readonly initialCount: number;
}

export interface UnitRegistry {
  getUnit(id: UnitTypeId): UnitDefinition | undefined;
}

export function createUnitRegistry(definitions: readonly UnitDefinition[]): UnitRegistry {
  const units = new Map<UnitTypeId, UnitDefinition>();
  for (const { id, expansionId, rules } of definitions) {
    if (!id.trim() || !expansionId.trim()) throw new Error('Для юнита нужны ID типа и набора');
    if (units.has(id)) throw new Error(`Повторный ID типа юнита «${id}»`);
    if (!Number.isSafeInteger(rules.majorityWeight) || rules.majorityWeight < 0) {
      throw new Error(`Недопустимый вес большинства юнита «${id}»`);
    }

    // У партии и каталога одна неизменяемая копия определения.
    units.set(id, Object.freeze({
      id,
      expansionId,
      rules: Object.freeze({
        ...rules,
        ...(rules.recallFeatureTypes && { recallFeatureTypes: Object.freeze([...rules.recallFeatureTypes]) }),
        placement: Object.freeze({
          ...rules.placement,
          featureTypes: Object.freeze([...rules.placement.featureTypes]),
        }),
      }),
    }));
  }
  return Object.freeze({ getUnit: (id: UnitTypeId) => units.get(id) });
}

export const unitRegistry = createUnitRegistry([
  {
    id: 'meeple',
    expansionId: 'base',
    rules: {
      placement: { featureTypes: ['road', 'city', 'monastery', 'field'], requiresEmptyRegion: true },
      blocksPlacement: true,
      majorityWeight: 1,
      returnsOnScoring: true,
    },
  },
  {
    id: 'abbot',
    expansionId: 'abbots',
    rules: {
      placement: { featureTypes: ['monastery', 'garden'], requiresEmptyRegion: true },
      recallFeatureTypes: ['monastery', 'garden'],
      blocksPlacement: true,
      majorityWeight: 1,
      returnsOnScoring: true,
    },
  },
]);
