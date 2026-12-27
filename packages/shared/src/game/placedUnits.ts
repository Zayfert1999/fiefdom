/** Создаёт размещение фигурки и читает единый список фигурок тайла. */
import type { PlacedTile, PlacedUnit, UnitPlacement } from './types';
import type { UnitTypeId } from './unitRegistry';

export function createPlacedUnit(unit: UnitPlacement, unitType: UnitTypeId): PlacedUnit {
  return { ...unit, id: JSON.stringify([unit.featureId, unit.playerId, unitType]), unitType };
}

export function getPlacedUnits(tile: PlacedTile | undefined): readonly PlacedUnit[] {
  return tile?.units ?? [];
}

export function withPlacedUnits(tile: PlacedTile, units: readonly PlacedUnit[]): PlacedTile {
  if (new Set(units.map(unit => unit.id)).size !== units.length) {
    throw new Error(`Повторный ID фигурки на тайле ${tile.x},${tile.y}`);
  }
  const { units: _previous, ...rest } = tile;
  return units.length ? { ...rest, units } : rest;
}
