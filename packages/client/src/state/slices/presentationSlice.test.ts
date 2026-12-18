// packages/client/src/state/slices/presentationSlice.test.ts
// ============================================
// 🧪 ТЕСТЫ ОЧЕРЕДИ ПОКАЗА ПОДСЧЁТА: queuedRegionKeys
// ============================================
// queuedRegionKeys нужен городским стенам: регион завершён уже в состоянии, а показ идёт по
// очереди — пока регион ждёт своей очереди, его стены не растут.
// Регионы одного хода перекрываются во времени.
// ============================================
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStore } from 'zustand/vanilla';
import type { CompletedRegion } from '@fiefdom/shared/game/scoring';
import { ANIMATION_TIMING } from '@fiefdom/shared/game/animationTiming';
import { createPresentationSlice } from './presentationSlice';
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

  it('публикует игровой снимок, скрытые очки и всех возвращаемых миплов вместе', async () => {
    const store = makeStore();
    const players = ['a', 'b'].map(id => ({
      id, name: id, color: '#000', score: id === 'a' ? 4 : 0, meepleCount: 8,
      pointsByCategory: { city: id === 'a' ? 4 : 0, road: 0, monastery: 0, field: 0 },
    }));
    const completed = {
      ...region('0,0:city'), winners: ['a'],
      meeples: ['a', 'a', 'b'].map((playerId, index) => ({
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
    const done = store.getState().whenScoreAnimationsIdle();
    await vi.advanceTimersByTimeAsync(ANIMATION_TIMING.meepleBeatMs + ANIMATION_TIMING.regionMs - 1);
    expect(store.getState().ghostMeeples).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(1);
    await expect(done).resolves.toBe(true);
    expect(store.getState().ghostMeeples).toEqual([]);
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

});
