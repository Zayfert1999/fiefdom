/** Проверяет звуковые переходы тайла, мипла, начисления и финального результата. */
/** Регрессии аудиособытий: примерка, сетевые снимки и последовательное раскрытие очков. */
import { describe, expect, it } from 'vitest';
import type { CompletedRegion } from '@fiefdom/shared/game/scoring';
import type { PreviewTile, TileInstance } from '@fiefdom/shared/game/types';
import { getTilePorts } from '@fiefdom/shared/game/tileUtils';
import { createPlacedUnit } from '@fiefdom/shared/game/placedUnits';
import { useGameStore, type GameStore } from '@/state/useGameStore';
import { getAudioScene, getGameSounds } from './audioEvents';

const tile: TileInstance = { id: 'a', geometrySeed: 'a:1', features: [] };
const preview: PreviewTile = {
  tile, x: 1, y: 0, rotation: 0, displayRotation: 0, validRotations: [0, 90], currentRotationIndex: 0,
};
const state = (patch: Partial<GameStore> = {}): GameStore => ({
  ...useGameStore.getInitialState(), phase: 'placeTile', ...patch,
});

describe('игровые звуковые события', () => {
  it('различает начало примерки, поворот на месте и перенос в другую клетку', () => {
    const empty = state();
    const placed = state({ previewTile: preview });
    const rotated = { ...preview, rotation: 90 as const, displayRotation: 90 };
    expect(getGameSounds(placed, empty)).toEqual(['tile_pickup']);
    expect(getGameSounds(state({ previewTile: rotated }), placed)).toEqual(['tile_rotate']);
    expect(getGameSounds(state({ previewTile: { ...rotated, x: 2 } }), placed)).toEqual(['tile_place']);
    expect(getGameSounds(state({ previewTile: { ...preview, y: 1 } }), placed)).toEqual(['tile_place']);
  });

  it('озвучивает своё размещение один раз и повторно берёт тайл при откате', () => {
    const before = state({ previewTile: preview });
    const moveSnapshot = {
      previewTile: preview, drawnTile: tile, board: before.board, regionManager: before.regionManager,
      players: before.players, deck: before.deck, previewTileRegionManager: before.regionManager,
    };
    const placed = state({ phase: 'unitAction', moveSnapshot });
    expect(getGameSounds(placed, before)).toEqual(['tile_place']);
    expect(getGameSounds(placed, { ...before, moveSnapshot: { ...moveSnapshot } })).toEqual(['tile_place']);
    expect(getGameSounds({ ...placed }, placed)).toEqual([]);
    expect(getGameSounds(before, placed)).toEqual(['tile_pickup']);
  });

  it('озвучивает сетевую анимацию соперника и пропускает восстановленный снимок', () => {
    const before = state({ roomId: 'room', isConnected: true });
    const meeple = { playerId: 'peer', featureId: 'city', color: '#000', x: 0, y: 0 };
    const placed = { ...before, placementAnimation: {
      tile: { templateId: tile.id, x: 1, y: 0, rotation: 0 as const, features: [], derivedPorts: getTilePorts(tile) },
      units: [createPlacedUnit(meeple, 'meeple')], startTime: 1,
    } };
    const dropping = { ...placed, placementAnimation: { ...placed.placementAnimation, unitsStarted: true } };
    expect(getGameSounds(placed, before)).toEqual(['tile_place']);
    expect(getGameSounds(dropping, placed)).toEqual(['meeple_place']);
    expect(getGameSounds({ ...dropping }, dropping)).toEqual([]);
    expect(getGameSounds(before, placed)).toEqual([]);
    expect(getGameSounds({ ...placed }, placed)).toEqual([]);
    expect(getGameSounds({ ...placed, isReconnectingToRoom: true }, before)).toEqual([]);
  });

  it('озвучивает снятие временного мипла и пропускает серверное подтверждение', () => {
    const before = state({ roomId: 'room', isConnected: true, phase: 'unitAction' });
    const moveSnapshot = {
      previewTile: preview, drawnTile: tile, board: before.board, regionManager: before.regionManager,
      players: before.players, deck: before.deck, previewTileRegionManager: before.regionManager,
    };
    const placed = { templateId: tile.id, x: 1, y: 0, rotation: 0 as const, features: [], derivedPorts: getTilePorts(tile) };
    const empty = { ...before, moveSnapshot, board: new Map([['1,0', placed]]) };
    const meeple = { playerId: 'own', featureId: 'city', color: '#000', x: 0, y: 0, isTemporary: true };
    const selected = { ...empty, board: new Map([['1,0', { ...placed, units: [createPlacedUnit(meeple, 'meeple')] }]]) };
    expect(getGameSounds(selected, empty)).toEqual(['meeple_place']);
    expect(getGameSounds({ ...selected, board: new Map(selected.board) }, selected)).toEqual([]);
    expect(getGameSounds(empty, selected)).toEqual(['meeple_return']);
    const ack = { ...selected, moveSnapshot: null, board: new Map([['1,0', {
      ...placed, units: [createPlacedUnit({ ...meeple, isTemporary: false }, 'meeple')],
    }]]) };
    expect(getGameSounds(ack, selected)).toEqual([]);
  });

  it('играет один акцент очков на регион и не озвучивает досрочный пропуск', () => {
    const region: CompletedRegion = {
      rootKey: '0,0:a', type: 'road', points: 2, winners: ['a', 'b'], isComplete: true,
      featureKeys: ['0,0:a'], meeples: [],
    };
    const waiting = state({ pendingScore: { a: 2, b: 2 } });
    const active = { ...waiting, completionAnimations: [{ region, startTime: 1 }] };
    expect(getGameSounds(active, waiting)).toEqual(['road_complete']);
    expect(getGameSounds({ ...active, pendingScore: {}, completionAnimations: [{ ...active.completionAnimations[0], scoreRevealed: true }] }, active)).toEqual(['score']);
    expect(getGameSounds(state(), active)).toEqual([]);
    const city = { ...region, rootKey: '0,0:b', type: 'city' as const, winners: [] };
    expect(getGameSounds({ ...waiting, completionAnimations: [{ region: city, startTime: 2 }] }, active)).toEqual(['city_complete']);
    const remaining = { ...region, meeples: region.winners.map(playerId => ({
      unitId: playerId, unitType: 'meeple',
      playerId, featureId: 'a', tileKey: '0,0', color: '#000', x: 0, y: 0, rotation: 0, featureType: 'road' as const,
    })) };
    const final = { ...waiting, completionAnimations: [{ region: remaining, startTime: 3, finalScoring: true }] };
    expect(getGameSounds(final, waiting)).toEqual([]);
    const returning = { ...final, completionAnimations: [{ ...final.completionAnimations[0], returnStarted: true }] };
    expect(getGameSounds(returning, final)).toEqual(['meeple_return']);
    expect(getGameSounds({ ...returning, pendingScore: {}, completionAnimations: [{ ...returning.completionAnimations[0], scoreRevealed: true }] }, returning)).toEqual(['score']);
  });

  it('для отзыва из окружённого сада озвучивает только очки и возврат', () => {
    const region: CompletedRegion = {
      rootKey: '0,0:garden', type: 'garden', reason: 'recall', isComplete: true, points: 9, winners: ['a'],
      featureKeys: ['0,0:garden'], meeples: [],
    };
    const before = state();
    const recall = { region, startTime: 1 };
    const active = { ...before, completionAnimations: [recall] };
    const scored = { ...active, completionAnimations: [{ ...recall, scoreRevealed: true }] };
    const returning = { ...scored, completionAnimations: [{ ...scored.completionAnimations[0], returnStarted: true }] };
    expect(getGameSounds({ ...active, completionAnimations: [{ ...recall, region: { ...region, reason: 'completion' } }] }, before))
      .toEqual(['monastery_complete']);
    expect(getGameSounds(active, before)).toEqual([]);
    expect(getGameSounds(scored, active)).toEqual(['score']);
    expect(getGameSounds(returning, scored)).toEqual(['meeple_return']);
    expect(getGameSounds(returning, returning)).toEqual([]);
  });

  it.each([null, 'room'])('озвучивает фактические итоги один раз в режиме %s', roomId => {
    const before = state({ roomId, isConnected: true, phase: 'endTurn' });
    const results = state({ ...before, phase: 'gameOver', gameEndTime: 1 });
    expect(getGameSounds(results, before)).toEqual(['victory']);
    expect(getGameSounds(results, results)).toEqual([]);
    expect(getGameSounds({ ...results, gameEndTime: null }, before)).toEqual([]);
    expect(getGameSounds(results, { ...before, isReconnectingToRoom: true })).toEqual([]);
    expect(getGameSounds({ ...before, phase: 'lobby' }, before)).toEqual([]);
  });

  it('подтверждает локальную выдачу тайла и отключает аудиосцену песочницы', () => {
    const before = state({ phase: 'startTurn', deckCount: 20 });
    const drawn = state({ drawnTile: tile, deckCount: 19 });
    expect(getGameSounds(drawn, before)).toEqual(['turn_start']);
    expect(getGameSounds({ ...drawn }, drawn)).toEqual([]);
    expect(getAudioScene(state({ phase: 'lobby', lobbyScreen: 'geometrySandbox' }))).toBe('silent');
  });
});
