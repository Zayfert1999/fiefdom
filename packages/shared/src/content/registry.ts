/** Явный состав игрового каталога, общий для клиентской и серверной сборок. */
import base from './expansions/base.json';
import { createContentRegistry } from './contentRegistry';

export const contentRegistry = createContentRegistry([base]);
