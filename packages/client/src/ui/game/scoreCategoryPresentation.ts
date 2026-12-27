/** Названия и иконки категорий очков для HUD и итогов. */
import { Castle, Church, Flower2, Route, Trophy, Wheat, type LucideIcon } from 'lucide-react';

const categories = new Map<string, { icon: LucideIcon; label: string }>([
  ['city', { icon: Castle, label: "categories.city" }],
  ['road', { icon: Route, label: "categories.road" }],
  ['monastery', { icon: Church, label: "categories.monastery" }],
  ['garden', { icon: Flower2, label: "categories.garden" }],
  ['field', { icon: Wheat, label: "categories.field" }],
]);

export function scoreCategoryPresentation(id: string) {
  return categories.get(id) ?? { icon: Trophy, label: id };
}
