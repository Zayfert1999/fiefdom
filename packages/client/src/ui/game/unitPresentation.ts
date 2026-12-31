/** Названия типов фигурок в панели действий и карточке игрока. */
import type { UnitTypeId } from '@fiefdom/shared/game/unitRegistry';

export function unitTypeLabel(type: UnitTypeId): string {
  if (type === 'meeple') return 'Миплы';
  if (type === 'abbot') return 'Аббаты';
  return type;
}
