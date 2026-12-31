/** Проверяет сочетания дополнений и правила размещения фермеров в Shared. */
import { describe, expect, it } from 'vitest';
import { createContentRegistry } from '../content/contentRegistry';
import { contentRegistry } from '../content/registry';
import { restoreBoardState } from '../serialization/serialization';
import { applyMove } from './applyMove';
import { initializeGame } from './initializeGame';
import { getAvailableActions } from './moveActions';
import { getPlacedUnits } from './placedUnits';
import { getValidPlacementCells, getValidRotations } from './tileUtils';
import { createUnitInventory } from './unitInventory';
import { unitRegistry } from './unitRegistry';

const start = (expansions: string[], showRegions = true) => initializeGame({
  config: { expansions, showRegions },
  players: ['a', 'b'].map(id => ({ id, name: id, color: '#334455' })),
  seed: 'farmers',
  deriveGeometrySeed: seed => seed,
});

function firstPlacement(game: ReturnType<typeof start>, templateId: string) {
  const drawnTile = game.deck.find(tile => tile.id === templateId)!;
  const [cell] = getValidPlacementCells(drawnTile, game.board);
  const [x, y] = cell.split(',').map(Number);
  return {
    turn: { ...game, drawnTile },
    placement: { x, y, rotation: getValidRotations(drawnTile, game.board, x, y)[0] },
    field: { type: 'placeUnit', unitType: 'meeple', featureId: drawnTile.features.find(({ type }) => type === 'field')!.id } as const,
  };
}

describe('Фермеры и поля', () => {
  it.each([
    { farmers: false, abbots: false, showRegions: true },
    { farmers: true, abbots: false, showRegions: true },
    { farmers: true, abbots: false, showRegions: false },
    { farmers: false, abbots: true, showRegions: true },
    { farmers: true, abbots: true, showRegions: true },
    { farmers: true, abbots: true, showRegions: false },
  ])('фермеры $farmers, аббаты $abbots, подсветка $showRegions', ({ farmers, abbots, showRegions }) => {
    const withoutFarmers = start(abbots ? ['abbots'] : []);
    const game = farmers ? start(abbots ? ['abbots', 'farmers'] : ['farmers'], showRegions) : withoutFarmers;
    expect(game.deck).toEqual(withoutFarmers.deck);
    expect(game.board).toEqual(withoutFarmers.board);
    expect(game.content.startTileId).toBe(withoutFarmers.content.startTileId);
    expect(game.players.map(({ inventory }) => inventory)).toEqual(withoutFarmers.players.map(({ inventory }) => inventory));
    const [meeple, abbot] = game.content.units;
    expect(meeple.rules.placement.featureTypes).toEqual(['road', 'city', 'monastery', ...(farmers ? ['field'] : [])]);
    expect(Object.isFrozen(meeple.rules.placement.featureTypes)).toBe(true);
    expect(abbot?.rules.placement.featureTypes).toEqual(abbots ? ['monastery', 'garden'] : undefined);
    expect(unitRegistry.getUnit('meeple')?.rules.placement.featureTypes).toEqual(['road', 'city', 'monastery']);
    expect(withoutFarmers.content.units[0].rules.placement.featureTypes).not.toContain('field');
    expect(Object.keys(game.players[0].pointsByCategory)).toEqual([
      'city', 'road', 'monastery', ...(abbots ? ['garden'] : []), ...(farmers ? ['field'] : []),
    ]);

    const { turn, placement, field } = firstPlacement(game, 'tile_FFFF-M');
    const actions = getAvailableActions(turn, 'a', placement);
    expect(actions.some(action => action.type === 'placeUnit' && action.featureId === field.featureId)).toBe(farmers);
    const result = applyMove(turn, 'a', placement, field);
    expect(result.ok).toBe(farmers);
    if (!result.ok) return;

    expect(getPlacedUnits(result.placedTile)).toMatchObject([{ unitType: 'meeple', featureId: field.featureId }]);
    const key = `${placement.x},${placement.y}:${field.featureId}`;
    expect(result.regionManager.canPlaceUnit(key, 'meeple')).toBe(false);
    expect(result.regions.every(({ type }) => type !== 'field')).toBe(true);
    const snapshot = { board: Object.fromEntries(result.board), regionManager: result.regionManager.serialize(), drawnTile: null };
    expect(restoreBoardState(snapshot, game.content).regionManager.getMetadata(key)?.unitCounts)
      .toEqual(new Map([['meeple', new Map([['a', 1]])]]));
    expect(() => restoreBoardState(snapshot, withoutFarmers.content)).toThrow(/фигурк/i);
  });

  it('предлагает только аббата при пустом запасе миплов и пропуск при пустом запасе обеих фигурок', () => {
    const game = start(['farmers', 'abbots']);
    const { turn, placement } = firstPlacement(game, 'tile_FFFF-M');
    const actions = (abbot: number) => getAvailableActions({
      ...turn,
      players: turn.players.map(player => ({ ...player, inventory: createUnitInventory(game.content.units, { meeple: 0, abbot }) })),
    }, 'a', placement);
    expect(actions(1)).toEqual([{ type: 'skip' }, { type: 'placeUnit', unitType: 'abbot', featureId: 'monastery' }]);
    expect(actions(0)).toEqual([{ type: 'skip' }]);
  });

  it.each([
    [{ unknown: ['field'] }, /неизвестный тип юнита/],
    [{ meeple: ['water'] }, /unitPlacementExtensions/],
    [{ meeple: ['field', 'field'] }, /Повторный тип региона/],
    [{ meeple: [] }, /unitPlacementExtensions/],
  ])('проверяет описание дополнительных целей %j', (unitPlacementExtensions, error) => {
    expect(() => createContentRegistry([
      contentRegistry.getExpansion('base'),
      { ...contentRegistry.getExpansion('farmers'), unitPlacementExtensions },
    ])).toThrow(error);
  });
});
