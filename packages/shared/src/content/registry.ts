/** Явный состав игрового каталога, общий для клиентской и серверной сборок. */
import base from './expansions/base.json';
import farmers from './expansions/farmers.json';
import abbots from './expansions/abbots.json';
import { createContentRegistry } from './contentRegistry';
import { baseScoreCategories } from '../game/scoreCategories';
import { unitRegistry } from '../game/unitRegistry';

export const contentRegistry = createContentRegistry([base, farmers, abbots], unitRegistry, [
  ...baseScoreCategories,
  { id: 'garden', expansionId: abbots.id, order: 40 },
  { id: 'field', expansionId: farmers.id, order: 50 },
]);
