/** Инварианты запаса нескольких типов и совместимость снимков игрока. */
import * as fc from 'fast-check';
import { expect, it } from 'vitest';
import { resolveGameContent } from '../content/resolveGameContent';
import { deserializePlayer, serializePlayer } from '../serialization/serialization';
import { createUnitInventory, getTotalUnitCount, getUnitCount, returnUnits, spendUnit } from './unitInventory';

const units = [{ id: 'meeple', initialCount: 8 }, { id: 'scout', initialCount: 2 }];

it('проверяет пределы, целые значения и состав запаса', () => {
  const initial = createUnitInventory(units);
  expect(getUnitCount(initial, 'constructor')).toBe(0);
  expect(() => spendUnit(initial, 'missing')).toThrow(/отсутствует/);
  expect(() => returnUnits(initial, 'scout', 1)).toThrow(/Недопустимое изменение/);
  expect(() => returnUnits(initial, 'scout', -1)).toThrow(/отрицательное/);
  expect(() => createUnitInventory(units, { meeple: 2, scout: 0.5 })).toThrow(/Недопустимый запас/);
  expect(() => createUnitInventory(units, { meeple: 8, scout: 2, extra: 1 })).toThrow(/вне состава/);
  expect(() => spendUnit(createUnitInventory(units, { meeple: 8, scout: 0 }), 'scout')).toThrow(/Недопустимое изменение/);
  expect(getTotalUnitCount(initial)).toBe(10);
});

it('расход и возврат независимо сохраняют число фигур каждого типа', () => {
  fc.assert(fc.property(fc.array(fc.tuple(fc.constantFrom(...units), fc.boolean()), { maxLength: 60 }), changes => {
    let inventory = createUnitInventory(units);
    const active: Record<string, number> = { meeple: 0, scout: 0 };
    for (const [{ id, initialCount }, spend] of changes) {
      const before = inventory;
      const available = getUnitCount(before, id);
      if (spend && available) {
        inventory = spendUnit(before, id);
        active[id]++;
      } else if (!spend && active[id]) {
        inventory = returnUnits(before, id, 1);
        active[id]--;
      }
      expect(getUnitCount(before, id)).toBe(available);
      expect(getUnitCount(inventory, id) + active[id]).toBe(initialCount);
      expect(getTotalUnitCount(inventory) + active.meeple + active.scout).toBe(10);
    }
  }), { seed: 91205 });
});

it('сериализует запас по типам и восстанавливает лимиты из состава партии', () => {
  const { units } = resolveGameContent({ expansions: [] });
  const saved = {
    id: 'a', name: 'Аня', color: '#334455', score: 0, inventory: { meeple: 5 },
    pointsByCategory: { city: 0, road: 0, field: 0, monastery: 0 },
  };
  const player = deserializePlayer(saved, units);
  expect(player).not.toHaveProperty('meepleCount');
  expect(player.inventory).toEqual({ meeple: { available: 5, initialCount: 8 } });
  const serialized = serializePlayer(player);
  expect(serialized).toMatchObject({ inventory: { meeple: 5 } });
  expect(serialized).not.toHaveProperty('meepleCount');
  expect(deserializePlayer(JSON.parse(JSON.stringify(serialized)), units)).toEqual(player);
  expect(() => deserializePlayer({ ...saved, inventory: { meeple: 9 } }, units)).toThrow(/Недопустимый запас/);
});
