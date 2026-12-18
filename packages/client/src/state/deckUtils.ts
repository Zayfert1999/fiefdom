/** Считает возможный остаток колоды по составу партии и открытым тайлам. */
import type { PlacedTile, TileDefinition, TileInstance } from '@fiefdom/shared/game/types';

export function getVirtualDeck(
    definitions: readonly TileDefinition[],
    board: ReadonlyMap<string, PlacedTile>,
    drawnTile?: TileInstance | null,
) {
    const usedCounts = new Map<string, number>();
    for (const tile of board.values()) {
        usedCounts.set(tile.templateId, (usedCounts.get(tile.templateId) ?? 0) + 1);
    }
    if (drawnTile) {
        usedCounts.set(drawnTile.id, (usedCounts.get(drawnTile.id) ?? 0) + 1);
    }
    return definitions.map(definition => ({
        definition,
        remaining: Math.max(0, definition.quantity - (usedCounts.get(definition.id) ?? 0)),
    }));
}
