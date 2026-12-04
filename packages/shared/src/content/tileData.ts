/** Реестр шаблонов тайлов базового набора для клиента и сервера. */
import type { Tile } from '../game/types';
import tileSetData from './expansions/base.json';

// ============================================
// 📦 ОСНОВНЫЕ ЭКСПОРТЫ
// ============================================
export const TILE_DEFINITIONS: Tile[] = tileSetData.tiles as unknown as Tile[];

const definitions = new Map(TILE_DEFINITIONS.map(tile => [tile.id, tile]));

export function getTileDefinition(templateId: string): Tile | undefined {
  return definitions.get(templateId);
}
