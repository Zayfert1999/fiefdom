/** Проверки владельцев типов юнитов и состава активной партии. */
import { describe, expect, it } from 'vitest';
import { createContentRegistry } from '../content/contentRegistry';
import { contentRegistry } from '../content/registry';
import { resolveGameContent } from '../content/resolveGameContent';
import { createUnitRegistry, unitRegistry, type UnitDefinition } from './unitRegistry';

const meeple = unitRegistry.getUnit('meeple')!;
const base = contentRegistry.getExpansion('base')!;
const scout: UnitDefinition = { ...meeple, id: 'scout', expansionId: 'scouts' };
const expansion = {
  id: 'scouts', version: '1.0.0', name: 'Разведчики', description: '', pieces: { scout: 2 }, tiles: [],
};

describe('реестр типов юнитов', () => {
  it('проверяет уникальность ID и корректность веса', () => {
    expect(() => createUnitRegistry([meeple, { ...scout, id: 'meeple' }])).toThrow(/Повторный ID/);
    expect(() => createUnitRegistry([{ ...scout, rules: { ...scout.rules, majorityWeight: -1 } }]))
      .toThrow(/Недопустимый вес/);
  });

  it('проверяет тип и владельца запаса при загрузке набора', () => {
    expect(() => createContentRegistry([base, expansion])).toThrow(/pieces\.scout.*неизвестный тип/);
    const units = createUnitRegistry([meeple, scout]);
    expect(() => createContentRegistry([base, { ...expansion, id: 'other' }], units))
      .toThrow(/запас фигурок «scout» задаёт набор «scouts»/);
  });

  it('берёт количество из активных наборов и фиксирует правила партии', () => {
    const featureTypes = [...scout.rules.placement.featureTypes];
    const units = createUnitRegistry([meeple, { ...scout, rules: {
      ...scout.rules, placement: { ...scout.rules.placement, featureTypes },
    } }]);
    const catalog = createContentRegistry([base, expansion], units);
    const active = resolveGameContent({ expansions: ['scouts'] }, catalog);
    const disabled = resolveGameContent({ expansions: [] }, catalog);
    featureTypes.pop();
    expect(active.units).toEqual([
      { ...meeple, initialCount: 8 },
      { ...scout, initialCount: 2 },
    ]);
    expect(disabled.units).toEqual([{ ...meeple, initialCount: 8 }]);
    expect(Object.isFrozen(active.units)).toBe(true);
    expect(Object.isFrozen(active.units[1].rules.placement.featureTypes)).toBe(true);
  });
});
