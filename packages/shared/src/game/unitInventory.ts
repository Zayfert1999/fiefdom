/** Неизменяемый запас фигурок. Лимиты определяются активным составом партии. */
import type { GameUnitDefinition, UnitTypeId } from './unitRegistry';

export type UnitCounts = Readonly<Record<UnitTypeId, number>>;
export type UnitInventory = Readonly<Record<UnitTypeId, Readonly<{ available: number; initialCount: number }>>>;

export const MEEPLE_UNIT_ID = 'meeple';

export function createUnitInventory(
  units: readonly Pick<GameUnitDefinition, 'id' | 'initialCount'>[],
  counts?: UnitCounts,
): UnitInventory {
  const entries = units.map(({ id, initialCount }) => {
    const available = counts === undefined ? initialCount : Object.prototype.hasOwnProperty.call(counts, id) ? counts[id] : undefined;
    if (!Number.isSafeInteger(initialCount) || initialCount < 1 ||
        available === undefined || !Number.isSafeInteger(available) || available < 0 || available > initialCount) {
      throw new Error(`Недопустимый запас юнита «${id}»`);
    }
    return [id, Object.freeze({ available, initialCount })] as const;
  });
  if (counts && Object.keys(counts).length !== entries.length) {
    throw new Error('В запасе есть юниты вне состава партии');
  }
  return Object.freeze(Object.fromEntries(entries));
}

export function getUnitCount(inventory: UnitInventory, id: UnitTypeId): number {
  return Object.prototype.hasOwnProperty.call(inventory, id) ? inventory[id].available : 0;
}

export function getTotalUnitCount(inventory: UnitInventory): number {
  return Object.values(inventory).reduce((total, unit) => total + unit.available, 0);
}

function changeUnitCount(inventory: UnitInventory, id: UnitTypeId, delta: number): UnitInventory {
  if (!Object.prototype.hasOwnProperty.call(inventory, id)) throw new Error(`Юнит «${id}» отсутствует в составе партии`);
  const unit = inventory[id];
  const available = unit.available + delta;
  if (!Number.isSafeInteger(delta) || available < 0 || available > unit.initialCount) {
    throw new Error(`Недопустимое изменение запаса юнита «${id}»`);
  }
  return delta === 0 ? inventory : Object.freeze({ ...inventory, [id]: Object.freeze({ ...unit, available }) });
}

export function spendUnit(inventory: UnitInventory, id: UnitTypeId): UnitInventory {
  return changeUnitCount(inventory, id, -1);
}

export function returnUnits(inventory: UnitInventory, id: UnitTypeId, count: number): UnitInventory {
  if (count < 0) throw new Error(`Нельзя вернуть отрицательное число юнитов «${id}»`);
  return changeUnitCount(inventory, id, count);
}

export function serializeUnitCounts(inventory: UnitInventory): UnitCounts {
  return Object.fromEntries(Object.entries(inventory).map(([id, unit]) => [id, unit.available]));
}
