/** Проверяет этапы очереди подсчёта очков и очистку временного состояния. */
// queuedRegionKeys нужен городским стенам: регион завершён уже в состоянии, а показ идёт по
// очереди — пока регион ждёт своей очереди, его стены не растут.
// Регионы одного хода перекрываются во времени.
import { createUnitInventory } from '@fiefdom/shared/game/unitInventory';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStore } from 'zustand/vanilla';
import type { CompletedRegion } from '@fiefdom/shared/game/scoring';
import { ANIMATION_TIMING, FINAL_SCORING_TIMING, RECALL_TIMING, resolutionDurationMs } from '@fiefdom/shared/game/animationTiming';
import { RegionManager } from '@fiefdom/shared/game/regionManager';
import { applyTileToBoardAndRM } from '@fiefdom/shared/game/tileUtils';
import { countPendingUnitReturns, createPresentationSlice } from './presentationSlice';
import { useGameStore, type GameStore } from '../useGameStore';

const makeStore = () =>
  createStore<GameStore>()((...a) => ({ ...useGameStore.getInitialState(), ...createPresentationSlice(...a) }));

const region = (rootKey: string, type: CompletedRegion['type'] = 'city'): CompletedRegion => ({
  rootKey,
  type,
  points: 4,
  winners: [],
  isComplete: true,
  featureKeys: [rootKey],
  meeples: [],
});

function expectIdle(state: GameStore) {
  expect(state).toMatchObject({
    completionAnimations: [], queuedRegionKeys: [], ghostMeeples: [], pendingScore: {}, pendingCategories: {},
    scoreAnimationBatch: null, scoreAnimationBatchIsFinal: false, finalScoringInProgress: false,
    placementAnimation: null,
  });
  expect(vi.getTimerCount()).toBe(0);
}

describe('queuedRegionKeys', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('первый регион сразу активен, остальные ждут в очереди', () => {
    const store = makeStore();
    store.getState().publishWithPresentation({}, { regions: [region('a'), region('b'), region('c')] });

    const state = store.getState();
    expect(state.completionAnimations.map((a) => a.region.rootKey)).toEqual(['a']);
    expect(state.queuedRegionKeys).toEqual(['b', 'c']);
  });

  it('удерживает очки по категории события до их раскрытия', async () => {
    const store = makeStore();
    const event: CompletedRegion = { ...region('0,0:monastery', 'monastery'), category: 'garden', winners: ['a'] };
    store.getState().publishWithPresentation({}, { regions: [event] });
    expect(store.getState().pendingCategories).toEqual({ a: { garden: 4 } });
    await vi.advanceTimersByTimeAsync(ANIMATION_TIMING.regionMs * 2);
    expect(store.getState().pendingCategories).toEqual({});
  });

  it('по ходу очереди ключ уходит из очереди ровно тогда, когда регион становится активным', async () => {
    const store = makeStore();
    store.getState().publishWithPresentation({}, { regions: [region('a'), region('b')] });

    await vi.advanceTimersByTimeAsync(ANIMATION_TIMING.regionStaggerMs);
    const state = store.getState();
    expect(state.completionAnimations.map((a) => a.region.rootKey)).toEqual(['a', 'b']);
    expect(state.queuedRegionKeys).toEqual([]);
  });

  it('когда очередь доиграна, список пуст и анимаций нет', async () => {
    const store = makeStore();
    store.getState().publishWithPresentation({}, { regions: [region('a'), region('b')] });

    await vi.advanceTimersByTimeAsync(ANIMATION_TIMING.regionMs * 2);
    expect(store.getState().queuedRegionKeys).toEqual([]);
    expect(store.getState().completionAnimations).toEqual([]);
  });

  it('проигрывает два монастыря одного хода с перекрытием', async () => {
    const store = makeStore();
    const first = region('0,0:monastery', 'monastery');
    const second = region('2,0:monastery', 'monastery');
    const startTime = Date.now();
    store.getState().publishWithPresentation({}, { regions: [first, second] });
    expect(store.getState().completionAnimations).toMatchObject([{ region: first, startTime }]);
    const batch = store.getState().scoreAnimationBatch;
    expect(batch).toEqual([first, second]);
    expect(store.getState().queuedRegionKeys).toEqual([second.rootKey]);
    await vi.advanceTimersByTimeAsync(ANIMATION_TIMING.regionStaggerMs);
    expect(store.getState().completionAnimations).toMatchObject([
      { region: first, startTime },
      { region: second, startTime: startTime + ANIMATION_TIMING.regionStaggerMs },
    ]);
    expect(store.getState().scoreAnimationBatch).toBe(batch);
    await vi.advanceTimersByTimeAsync(ANIMATION_TIMING.regionMs);
    expect(store.getState().completionAnimations).toEqual([]);
  });

  it('новые регионы дописываются в хвост очереди', () => {
    const store = makeStore();
    store.getState().publishWithPresentation({}, { regions: [region('a'), region('b')] });
    const next = region('c');
    store.getState().publishWithPresentation({}, { regions: [next] });
    expect(store.getState().scoreAnimationBatch?.map(item => item.rootKey)).toEqual(['a', 'b']);
    expect(store.getState().queuedRegionKeys).toEqual(['b', 'c']);
  });

  it('показывает короткий отзыв внутри обычной группы и ждёт самый длинный эффект', async () => {
    const store = makeStore();
    const completed = { ...region('0,0:monastery', 'monastery'), reason: 'completion' } as const;
    const recall = {
      ...region('1,0:garden', 'garden'), reason: 'recall', winners: ['a'],
      meeples: [{ unitId: 'abbot-a', unitType: 'abbot', playerId: 'a', tileKey: '1,0', featureId: 'garden',
        featureType: 'garden', rotation: 0, color: '#000', x: 50, y: 50 }],
    } satisfies CompletedRegion;
    const regions = [completed, recall];
    store.getState().publishWithPresentation({}, { regions, meeplePlaced: false });
    const done = store.getState().whenScoreAnimationsIdle();
    const recallStart = ANIMATION_TIMING.tileBeatMs + ANIMATION_TIMING.regionStaggerMs;
    await vi.advanceTimersByTimeAsync(recallStart + RECALL_TIMING.regionMs * RECALL_TIMING.scoreRevealFraction);
    expect(store.getState().pendingCategories).toEqual({ a: { garden: 0 } });
    expect(countPendingUnitReturns(store.getState().ghostMeeples).get('a')?.get('abbot')).toBe(1);
    await vi.advanceTimersByTimeAsync(RECALL_TIMING.regionMs * (1 - RECALL_TIMING.scoreRevealFraction) + 1);
    expect(store.getState().ghostMeeples).toEqual([]);
    expect(store.getState().completionAnimations.map(event => event.region)).toEqual([completed]);

    const serverEnd = resolutionDurationMs({ regions, unitPlaced: false });
    await vi.advanceTimersByTimeAsync(serverEnd - recallStart - RECALL_TIMING.regionMs - 2);
    expect(store.getState().completionAnimations).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(done).resolves.toBe(true);
    expectIdle(store.getState());
  });

  it('пропуск и сброс очищают очередь вместе с анимациями', () => {
    const store = makeStore();
    store.getState().publishWithPresentation({}, { regions: [region('a'), region('b')] });
    store.getState().skipScoreAnimations();
    expect(store.getState().queuedRegionKeys).toEqual([]);
    expect(store.getState().completionAnimations).toEqual([]);

    store.getState().publishWithPresentation({}, { regions: [region('c'), region('d')] });
    store.getState().resetScoreAnimations();
    expect(store.getState().queuedRegionKeys).toEqual([]);
  });

  it('пустой список регионов очередь не трогает', () => {
    const store = makeStore();
    store.getState().publishWithPresentation({}, { regions: [] });
    expect(store.getState().queuedRegionKeys).toEqual([]);
  });

  it('публикует игровой снимок, скрытые очки и возвраты разных типов вместе', async () => {
    const store = makeStore();
    const players = ['a', 'b'].map(id => ({
      id, name: id, color: '#000', score: id === 'a' ? 4 : 0,
      inventory: createUnitInventory([{ id: 'meeple', initialCount: 8 }, { id: 'keeper', initialCount: 1 }]),
      pointsByCategory: { city: id === 'a' ? 4 : 0, road: 0, monastery: 0, field: 0 },
    }));
    const completed = {
      ...region('0,0:city'), winners: ['a'],
      meeples: ['a', 'a', 'b'].map((playerId, index) => ({
        unitId: `unit-${index}`, unitType: index === 1 ? 'keeper' : 'meeple',
        playerId, tileKey: `${index},0`, featureId: 'city', featureType: 'city' as const,
        rotation: 0, x: 0, y: 0, color: '#000',
      })),
    };
    const seen: GameStore[] = [];
    const stop = store.subscribe(state => seen.push(state));
    store.getState().publishWithPresentation({ players }, { regions: [completed], meeplePlaced: true });
    expect(seen[0]).toMatchObject({
      players, pendingScore: { a: 4 }, queuedRegionKeys: [completed.rootKey],
      ghostMeeples: completed.meeples.map(({ playerId }) => ({ playerId, status: 'waiting' })),
    });
    expect(countPendingUnitReturns(seen[0].ghostMeeples)).toEqual(new Map([
      ['a', new Map([['meeple', 1], ['keeper', 1]])],
      ['b', new Map([['meeple', 1]])],
    ]));
    const done = store.getState().whenScoreAnimationsIdle();
    await vi.advanceTimersByTimeAsync(ANIMATION_TIMING.meepleBeatMs + ANIMATION_TIMING.regionMs - 1);
    expect(store.getState().ghostMeeples).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(1);
    await expect(done).resolves.toBe(true);
    expect(store.getState().ghostMeeples).toEqual([]);
    expect(countPendingUnitReturns(store.getState().ghostMeeples).size).toBe(0);
    expect(store.getState().players).toBe(players);
    stop();
  });

  it('отменяет старые этапы и ожидания даже при синхронном сбросе из подписчика', async () => {
    const store = makeStore();
    const stop = store.subscribe(state => {
      if (state.queuedRegionKeys.length) state.resetScoreAnimations();
    });
    store.getState().publishWithPresentation({}, { regions: [region('a')] });
    stop();
    expect(vi.getTimerCount()).toBe(0);
    store.getState().publishWithPresentation({}, { regions: [region('b')], meeplePlaced: false });
    const cancelled = store.getState().whenScoreAnimationsIdle();
    store.getState().resetScoreAnimations({ phase: 'lobby' });
    await expect(cancelled).resolves.toBe(false);
    await vi.runAllTimersAsync();
    expect(store.getState()).toMatchObject({ phase: 'lobby', completionAnimations: [], ghostMeeples: [] });
  });

  it('игнорирует исторические эффекты скрытой вкладки и открывает ожидание после пропуска', async () => {
    const store = makeStore();
    vi.stubGlobal('document', { hidden: true });
    store.getState().publishWithPresentation({ phase: 'endTurn' }, { regions: [region('hidden')], finalScoring: true });
    expect(store.getState().phase).toBe('endTurn');
    await expect(store.getState().whenScoreAnimationsIdle()).resolves.toBe(true);
    vi.unstubAllGlobals();

    store.getState().publishWithPresentation({}, { regions: [region('visible')], finalScoring: true });
    const skipped = store.getState().whenScoreAnimationsIdle();
    store.getState().skipScoreAnimations();
    await expect(skipped).resolves.toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([false, true])('ждёт установку последнего локального тайла без завершений (мипл: %s)', async (meeplePlaced) => {
    const store = useGameStore;
    store.getState().initGame([{ id: 'a', name: 'A', color: '#000' }], { expansions: [] });
    const drawnTile = store.getState().deck.find(tile => tile.id === 'tile_FFFF-M');
    expect(drawnTile).toBeDefined();
    store.setState({ drawnTile, deck: [], deckCount: 0, phase: 'placeTile' });
    try {
      store.getState().startPreview(0, 1);
      store.getState().confirmPreview();
      if (meeplePlaced) store.getState().selectUnitAction({ type: 'placeUnit', unitType: 'meeple', featureId: 'monastery' }, { x: 50, y: 50 });
      store.getState().confirmUnitAction();
      const placementMs = meeplePlaced ? 1000 : 700;
      const done = store.getState().whenScoreAnimationsIdle();
      expect(store.getState().finalScoringInProgress).toBe(true);
      await vi.advanceTimersByTimeAsync(placementMs - 1);
      expect(store.getState()).toMatchObject({ phase: 'endTurn', completionAnimations: [] });
      expect(store.getState().ghostMeeples.map(ghost => ghost.status)).toEqual(meeplePlaced ? ['waiting'] : []);
      await vi.advanceTimersByTimeAsync(1);
      expect(store.getState().completionAnimations).toHaveLength(meeplePlaced ? 1 : 0);
      await vi.runAllTimersAsync();
      await expect(done).resolves.toBe(true);
      expect(store.getState().phase).toBe('gameOver');
      expect(store.getState().players[0]).toMatchObject({ score: meeplePlaced ? 2 : 0, inventory: { meeple: { available: 8 } } });
      expectIdle(store.getState());
    } finally {
      store.getState().resetScoreAnimations(store.getInitialState());
    }
  });

  it('ставит немедленно полученный финальный снимок после нескольких завершений и паузы', async () => {
    const store = makeStore();
    const completed = [region('a'), region('b', 'road'), region('c', 'monastery')];
    const remaining = [region('final', 'field')];
    const { publishWithPresentation, whenScoreAnimationsIdle } = store.getState();
    publishWithPresentation({}, { regions: completed, meeplePlaced: false });
    publishWithPresentation({}, { regions: remaining, finalScoring: true });
    const done = whenScoreAnimationsIdle();
    await vi.advanceTimersByTimeAsync(700 + 360);
    expect(store.getState().completionAnimations.map(({ region }) => region)).toEqual(completed);
    await vi.advanceTimersByTimeAsync(3000);
    expect(store.getState()).toMatchObject({ completionAnimations: [], finalScoringInProgress: true });
    await vi.advanceTimersByTimeAsync(499);
    expect(store.getState().completionAnimations).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(store.getState().completionAnimations).toMatchObject([{ region: remaining[0], finalScoring: true }]);
    await vi.advanceTimersByTimeAsync(FINAL_SCORING_TIMING.regionMs);
    await expect(done).resolves.toBe(true);
    expectIdle(store.getState());
  });

  it('выдерживает оставшееся время установки, если следующий тайл невозможно выдать', async () => {
    const store = useGameStore;
    store.getState().initGame([{ id: 'a', name: 'A', color: '#000' }], { expansions: [] });
    const drawnTile = store.getState().deck.find(tile => tile.id === 'tile_FFFF-M');
    const blockedTile = store.getState().deck.find(tile => tile.id === 'tile_CCCC-S');
    if (!drawnTile || !blockedTile) throw new Error('В базовой колоде нет тайлов сценария');
    const { newBoard, newRM } = applyTileToBoardAndRM(new Map(), new RegionManager(), drawnTile, 0, 0, 0);
    store.setState({ board: newBoard, regionManager: newRM, drawnTile, deck: [blockedTile], deckCount: 1, phase: 'placeTile' });
    try {
      store.getState().startPreview(0, 1);
      store.getState().confirmPreview();
      store.getState().selectUnitAction({ type: 'placeUnit', unitType: 'meeple', featureId: 'monastery' }, { x: 50, y: 50 });
      store.getState().confirmUnitAction();
      expect(store.getState().phase).toBe('startTurn');
      await expect(store.getState().whenScoreAnimationsIdle()).resolves.toBe(true);
      await vi.advanceTimersByTimeAsync(200);
      store.getState().drawTile();
      await vi.advanceTimersByTimeAsync(799);
      expect(store.getState().ghostMeeples.map(ghost => ghost.status)).toEqual(['waiting']);
      await vi.advanceTimersByTimeAsync(1);
      expect(store.getState().ghostMeeples.map(ghost => ghost.status)).toEqual(['active']);
      await vi.runAllTimersAsync();
      expect(store.getState().phase).toBe('gameOver');
      expectIdle(store.getState());
    } finally {
      store.getState().resetScoreAnimations(store.getInitialState());
    }
  });

  it('выдерживает остаток паузы, если финальный снимок получен после обычной группы', async () => {
    const store = makeStore();
    const { publishWithPresentation } = store.getState();
    publishWithPresentation({}, { regions: [region('a')] });
    await vi.advanceTimersByTimeAsync(3200);
    expectIdle(store.getState());
    publishWithPresentation({}, { regions: [region('final', 'road')], finalScoring: true });
    await vi.advanceTimersByTimeAsync(299);
    expect(store.getState().completionAnimations).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(store.getState().completionAnimations).toHaveLength(1);
    await vi.runAllTimersAsync();
    expectIdle(store.getState());
  });

  it.each([
    [1, 2000, 0],
    [5, 3400, 350],
    [10, 5150, 350],
    [25, 8000, 250],
  ])('распределяет %i финальных регионов в одной группе на %i мс', async (count, duration, interval) => {
    const store = makeStore();
    const categories = ['field', 'garden', 'monastery', 'city', 'road'] as const;
    const regions = Array.from({ length: count }, (_, i) => region(String(i), categories[i % categories.length]));
    const original = [...regions];
    const ordered = [...categories].reverse().flatMap(type => original.filter(item => item.type === type));
    const start = Date.now();
    const starts: [CompletedRegion, number][] = [];
    store.subscribe((state, previous) => {
      for (const event of state.completionAnimations) {
        if (!previous.completionAnimations.some(item => item.region === event.region)) {
          starts.push([event.region, event.startTime - start]);
        }
      }
    });
    store.getState().publishWithPresentation({}, { regions, finalScoring: true });
    expect(store.getState().scoreAnimationBatch).toEqual(ordered);
    expect(regions).toEqual(original);
    await vi.advanceTimersByTimeAsync(duration - 1);
    expect(starts).toEqual(ordered.map((item, index) => [item, index * interval]));
    expect(store.getState().completionAnimations).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expectIdle(store.getState());
  });

  it.each([
    ['установка', 0],
    ['обычная группа', 700],
    ['пауза', 3700],
    ['финальная группа', 4200],
  ])('пропускает финальный показ на этапе «%s»', async (_stage, elapsed) => {
    const store = makeStore();
    const completed = { ...region('a'), winners: ['winner'] };
    const final = {
      ...region('final', 'field'),
      winners: ['winner', 'tied'],
      meeples: ['winner', 'winner', 'tied', 'loser'].map((playerId, i) => ({
        unitId: String(i), unitType: 'meeple',
        playerId, tileKey: `${i},0`, featureId: 'field', featureType: 'field' as const,
        rotation: 0, x: 50, y: 50, color: '#000',
      })),
    };
    const players = ['winner', 'tied', 'loser'].map((id, i) => ({
      id, name: id, color: '#000', score: [8, 4, 0][i], inventory: createUnitInventory([{ id: 'meeple', initialCount: 8 }]),
      pointsByCategory: { road: 0, city: i === 0 ? 4 : 0, monastery: 0, field: i < 2 ? 4 : 0 },
    }));
    store.getState().publishWithPresentation({}, { regions: [completed], meeplePlaced: false });
    store.getState().publishWithPresentation({ players }, { regions: [final], finalScoring: true });
    expect(store.getState().ghostMeeples.map(({ points }) => points)).toEqual([4, undefined, 4, undefined]);
    const done = store.getState().whenScoreAnimationsIdle();
    await vi.advanceTimersByTimeAsync(elapsed);
    expect(store.getState().finalScoringInProgress).toBe(true);
    store.getState().skipScoreAnimations();
    await expect(done).resolves.toBe(true);
    await vi.runAllTimersAsync();
    expectIdle(store.getState());
    expect(store.getState().players).toEqual(players);
  });

  it('раскрывает очки каждого победителя один раз и удерживает всех миплов до конца эффекта', async () => {
    const store = makeStore();
    const final = {
      ...region('final', 'road'), isComplete: false, winners: ['a', 'b'],
      meeples: ['a', 'b', 'c'].map((playerId, i) => ({
        unitId: String(i), unitType: 'meeple',
        playerId, tileKey: `${i},0`, featureId: 'road', featureType: 'road' as const,
        rotation: 0, x: 50, y: 50, color: '#000',
      })),
    };
    store.getState().publishWithPresentation({}, { regions: [final], finalScoring: true });
    await vi.advanceTimersByTimeAsync(499);
    expect(store.getState().pendingScore).toEqual({ a: 4, b: 4 });
    await vi.advanceTimersByTimeAsync(1);
    expect(store.getState().pendingScore).toEqual({ a: 0, b: 0 });
    expect(store.getState().pendingCategories).toEqual({ a: { road: 0 }, b: { road: 0 } });
    await vi.advanceTimersByTimeAsync(140);
    expect(store.getState().completionAnimations).toMatchObject([{ scoreRevealed: true, returnStarted: true }]);
    await vi.advanceTimersByTimeAsync(1359);
    expect(store.getState().ghostMeeples).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(1);
    expectIdle(store.getState());
  });

  it('выход в лобби отменяет финальный показ и старое ожидание', async () => {
    const store = useGameStore;
    store.getState().publishWithPresentation({ phase: 'endTurn' }, { regions: [region('a')], finalScoring: true });
    const done = store.getState().whenScoreAnimationsIdle();
    store.getState().exitToLobby();
    await expect(done).resolves.toBe(false);
    await vi.runAllTimersAsync();
    expect(store.getState().phase).toBe('lobby');
    expectIdle(store.getState());
    store.setState(store.getInitialState());
  });
});
