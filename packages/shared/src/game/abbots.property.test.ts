/** Проверяет полные партии с аббатами и восстановление каждого снимка из сетевого формата. */
import * as fc from 'fast-check';
import { expect, it } from 'vitest';
import { deserializePlayer, restoreBoardState, serializePlayer } from '../serialization/serialization';
import { applyMove } from './applyMove';
import { finalizeRegions } from './applyRegions';
import { drawPlayableTile } from './deck';
import { initializeGame } from './initializeGame';
import { getAvailableActions } from './moveActions';
import { getPlacedUnits } from './placedUnits';
import type { CompletedRegion } from './scoring';
import { getValidPlacementCells, getValidRotations } from './tileUtils';

const profiles = ['a', 'b', 'c'].map(id => ({ id, name: id, color: '#334455' }));
const decisions = fc.tuple(fc.nat(4095), fc.nat(3), fc.nat(255));
type Decision = [number, number, number];

function play(seed: string, choices: readonly Decision[], exercised: Set<string>) {
  const { content, totalTiles, ...initial } = initializeGame({
    config: { expansions: ['farmers', 'abbots'] }, players: profiles, seed, deriveGeometrySeed: value => value,
  });
  let { board, regionManager, players, deck } = initial;
  const evaluated = new Set<string>();
  const pointsByPlayer = new Map(players.map(player => [player.id, new Map<string, number>()]));
  const snapshot = () => ({
    board: Object.fromEntries(board),
    players: players.map(serializePlayer), regionManager: regionManager.serialize(), deck, drawnTile: null,
  });

  function check(regions: readonly CompletedRegion[]) {
    for (const region of regions) {
      if (region.type === 'field') {
        expect(region.reason).toBe('final');
        exercised.add('final:field');
      }
      expect(evaluated.has(region.rootKey), region.rootKey).toBe(false);
      evaluated.add(region.rootKey);
      for (const id of region.winners) {
        const totals = pointsByPlayer.get(id)!;
        const category = region.category ?? region.type;
        totals.set(category, (totals.get(category) ?? 0) + region.points);
      }
    }

    const active = [...board].flatMap(([key, tile]) => getPlacedUnits(tile).map(unit => ({ key, ...unit })));
    const countsByRoot = new Map<string, Map<string, Map<string, number>>>();
    for (const unit of active) {
      const root = regionManager.find(`${unit.key}:${unit.featureId}`);
      expect(root).toBeDefined();
      expect(regionManager.getMetadata(root!)?.isScored).toBe(false);
      const types = countsByRoot.get(root!) ?? new Map<string, Map<string, number>>();
      const owners = types.get(unit.unitType) ?? new Map<string, number>();
      owners.set(unit.playerId, (owners.get(unit.playerId) ?? 0) + 1);
      types.set(unit.unitType, owners);
      countsByRoot.set(root!, types);
    }
    const state = snapshot();
    const actualCounts = new Map<string, ReadonlyMap<string, ReadonlyMap<string, number>>>();
    for (const root of Object.keys(state.regionManager.metadata)) {
      const counts = regionManager.getMetadata(root)?.unitCounts;
      if (counts?.size) actualCounts.set(root, counts);
    }
    expect(actualCounts).toEqual(countsByRoot);
    for (const player of players) {
      const totals = pointsByPlayer.get(player.id)!;
      expect(player.score).toBe([...totals.values()].reduce((sum, points) => sum + points, 0));
      expect(player.pointsByCategory).toEqual(Object.fromEntries(content.scoreCategories.map(({ id }) => [id, totals.get(id) ?? 0])));
      for (const { id, initialCount } of content.units) {
        const available = player.inventory[id].available;
        expect(available).toBeGreaterThanOrEqual(0);
        expect(available + active.filter(unit => unit.playerId === player.id && unit.unitType === id).length).toBe(initialCount);
      }
    }
    expect(board.size + deck.length).toBe(totalTiles);
    const wire: typeof state = JSON.parse(JSON.stringify(state));
    const restored = restoreBoardState(wire, content);
    // JSON нормализует знаковый ноль в координатах повёрнутых спотов.
    expect(Object.fromEntries(restored.board)).toEqual(wire.board);
    expect(restored.regionManager.serialize()).toEqual(state.regionManager);
    expect(wire.players.map(player => deserializePlayer(player, content.units, content.scoreCategories))).toEqual(players);
  }

  check([]);
  for (const [index, [cell, group, choice]] of choices.entries()) {
    const { drawnTile, newDeck } = drawPlayableTile(deck, board);
    if (!drawnTile) break;
    const cells = [...getValidPlacementCells(drawnTile, board)];
    const [x, y] = cells[cell % cells.length].split(',').map(Number);
    const rotations = getValidRotations(drawnTile, board, x, y);
    const placement = { x, y, rotation: rotations[choice % rotations.length] };
    const currentTurn = index % players.length;
    const playerId = players[currentTurn].id;
    const turn = { board, regionManager, players, currentTurn, drawnTile };
    const before = JSON.stringify(snapshot());
    const wrongPlayer = players[(currentTurn + 1) % players.length].id;
    expect(applyMove(turn, wrongPlayer, placement, { type: 'skip' })).toMatchObject({ ok: false, error: 'NOT_YOUR_TURN' });
    expect(applyMove(turn, playerId, placement, { type: 'placeUnit', unitType: 'unknown', featureId: 'garden' }).ok).toBe(false);
    expect(JSON.stringify(snapshot())).toBe(before);
    const available = getAvailableActions(turn, playerId, placement);
    const preferred = available.filter(action => group === 0 ? action.type === 'recallUnit'
      : group === 1 ? action.type === 'placeUnit' && action.unitType === 'abbot' : action.type === 'placeUnit');
    const actions = (group < 3 && preferred.length) ? preferred : available;
    const action = actions[choice % actions.length];
    const result = applyMove(turn, playerId, placement, action);
    if (!result.ok) throw new Error(result.error);
    exercised.add(`rotation:${placement.rotation}`);
    if (action.type === 'recallUnit') exercised.add('recall');
    if (action.type === 'placeUnit') exercised.add(`${action.unitType}:${action.featureId === 'garden' ? 'garden' : 'region'}`);
    expect(JSON.stringify(snapshot())).toBe(before);
    ({ board, regionManager, players } = result);
    deck = newDeck;
    check(result.regions);
  }
  expect(drawPlayableTile(deck, board).drawnTile).toBeNull();
  const result = finalizeRegions(board, regionManager, players, content.scoreCategories);
  ({ board, regionManager, players } = result);
  check(result.regions);
  expect([...board.values()].flatMap(getPlacedUnits)).toEqual([]);
  expect(finalizeRegions(board, regionManager, players, content.scoreCategories).regions).toEqual([]);
  return snapshot();
}

it('проводит детерминированные партии до финала с отзывами и всеми поворотами', () => {
  const exercised = new Set<string>();
  fc.assert(fc.property(fc.string({ minLength: 1 }), fc.array(decisions, { minLength: 71, maxLength: 71 }),
    (seed, choices) => {
      expect(play(seed, choices, exercised)).toEqual(play(seed, choices, exercised));
    }), { seed: 190760, numRuns: 12 });
  expect([...exercised]).toEqual(expect.arrayContaining([
    'rotation:0', 'rotation:90', 'rotation:180', 'rotation:270', 'recall', 'abbot:garden', 'abbot:region', 'meeple:region', 'final:field',
  ]));
}, 60_000);
