/** Публичные типы, правила и ресурсы, общие для клиента и сервера. */
export * as protocol from './protocol';
export * as prng from './prng';

export * from './game/types';
export * from './game/constants';
export * from './game/deck';
export * from './game/regionManager';
export * from './game/scoring';
export * from './game/tileUtils';
export * from './game/portUtils';
export * from './game/gameConfig';
export * from './game/initializeGame';
export * from './game/unitRegistry';
export * from './game/unitInventory';
export * from './game/placedUnits';
export * from './game/moveActions';
export * from './game/scoreCategories';
export * from './content/types';
export * from './content/contentRegistry';
export * from './content/registry';
export * from './content/resolveGameContent';
export * from './content/tileData';
export * from './geometry/types';
export * from './serialization/serialization';
