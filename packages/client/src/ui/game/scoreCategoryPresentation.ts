/** Названия и иконки категорий очков для HUD и итогов. */
import { Castle, Church, Flower2, Route, Trophy, Wheat, type LucideIcon } from 'lucide-react';

const categories = new Map<string, { icon: LucideIcon; label: string }>([
  ['city', { icon: Castle, label: 'Города' }],
  ['road', { icon: Route, label: 'Дороги' }],
  ['monastery', { icon: Church, label: 'Монастыри' }],
  ['garden', { icon: Flower2, label: 'Сады' }],
  ['field', { icon: Wheat, label: 'Поля' }],
]);

export function scoreCategoryPresentation(id: string) {
  return categories.get(id) ?? { icon: Trophy, label: id };
}
