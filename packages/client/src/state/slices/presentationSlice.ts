/** Показывает применённые оценки регионов, временные счётчики HUD и визуальных миплов. */
import type { StateCreator } from 'zustand';
import type { GameStore } from '../useGameStore';
import type { CompletedRegion, RegionMeeple } from '@fiefdom/shared/game/scoring';
import type { FeatureType } from '@fiefdom/shared/game/types';
import { ANIMATION_TIMING, regionStartOffsetMs } from '@fiefdom/shared/game/animationTiming';

export interface GhostMeeple extends RegionMeeple {
  id: string;
  regionKey: string;
  points?: number;
  status: 'waiting' | 'active';
}

type PendingCategories = Record<string, Partial<Record<FeatureType, number>>>;

export interface PresentationSlice {
  ghostMeeples: GhostMeeple[];
  pendingScore: Record<string, number>;
  pendingCategories: PendingCategories;
  queuedRegionKeys: string[];
  scoreAnimationBatch: readonly CompletedRegion[] | null;
  publishWithPresentation: (
    update: Partial<GameStore>,
    presentation?: { regions: readonly CompletedRegion[]; finalScoring?: boolean; meeplePlaced?: boolean },
  ) => void;
  whenScoreAnimationsIdle: () => Promise<boolean>;
  skipScoreAnimations: () => void;
  resetScoreAnimations: (update?: Partial<GameStore>) => void;
}

type AnimationBatch = {
  regions: readonly CompletedRegion[];
  finalScoring: boolean;
  placementDelay: number;
};

export const createPresentationSlice: StateCreator<GameStore, [], [], PresentationSlice> = (set) => {
  const queue: AnimationBatch[] = [];
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let running = false;
  let generation = 0;
  let waiters: Array<(completed: boolean) => void> = [];

  const schedule = (callback: () => void, delay: number): void => {
    if (delay === 0) {
      callback();
      return;
    }
    const timer = setTimeout(() => {
      timers.delete(timer);
      callback();
    }, delay);
    timers.add(timer);
  };

  const settleWaiters = (completed: boolean) => {
    const current = waiters;
    waiters = [];
    current.forEach(resolve => resolve(completed));
  };

  const clearAll = (completed: boolean, update?: Partial<GameStore>) => {
    generation++;
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    queue.length = 0;
    running = false;
    settleWaiters(completed);
    set({
      ghostMeeples: [], pendingScore: {}, pendingCategories: {}, queuedRegionKeys: [],
      completionAnimations: [], scoreAnimationBatch: null, placementAnimation: null,
      ...update,
    });
  };

  const changeScores = (
    state: GameStore, regions: readonly CompletedRegion[], direction: 1 | -1
  ) => {
    const pendingScore = { ...state.pendingScore };
    const pendingCategories = { ...state.pendingCategories };
    for (const region of regions) {
      for (const winner of region.winners) {
        const points = direction * region.points;
        pendingScore[winner] = (pendingScore[winner] ?? 0) + points;
        const categories = { ...pendingCategories[winner] };
        categories[region.type] = (categories[region.type] ?? 0) + points;
        pendingCategories[winner] = categories;
      }
    }
    return { pendingScore, pendingCategories };
  };

  // Партия может завершиться сразу после принятого хода. Обычная и финальная
  // группы идут по очереди, а регионы внутри каждой группы перекрываются во времени.
  function playNext(): void {
    const batch = queue.shift();
    if (!batch) {
      running = false;
      settleWaiters(true);
      return;
    }
    const batchGeneration = generation;
    const { regions, finalScoring, placementDelay } = batch;
    if (regions.length) set({ scoreAnimationBatch: regions });
    for (const [index, region] of regions.entries()) {
      if (batchGeneration !== generation) return;
      const key = region.rootKey;
      const start = placementDelay + regionStartOffsetMs(index);
      schedule(() => set(state => ({
        completionAnimations: [...state.completionAnimations, { region, startTime: Date.now(), ...(finalScoring ? { finalScoring } : {}), scoreRevealed: false }],
        queuedRegionKeys: state.queuedRegionKeys.filter(k => k !== key),
        ghostMeeples: state.ghostMeeples.map(g => g.regionKey === key ? { ...g, status: 'active' as const } : g),
      })), start);
      if (batchGeneration !== generation) return;
      schedule(() => set(state => ({
        ...changeScores(state, [region], -1),
        completionAnimations: state.completionAnimations.map(a => a.region === region ? { ...a, scoreRevealed: true } : a),
      })), start + ANIMATION_TIMING.regionMs * ANIMATION_TIMING.scoreRevealFraction);
      if (region.meeples.length) {
        schedule(() => set(state => ({
          completionAnimations: state.completionAnimations.map(a => a.region === region ? { ...a, returnStarted: true } : a),
        })), start + ANIMATION_TIMING.regionMs * ANIMATION_TIMING.meepleReturnFraction);
      }
      schedule(() => set(state => ({
        completionAnimations: state.completionAnimations.filter(a => a.region !== region),
        ghostMeeples: state.ghostMeeples.filter(g => g.regionKey !== key),
      })), start + ANIMATION_TIMING.regionMs);
    }
    if (batchGeneration !== generation) return;
    const regionBeat = regions.length ? regionStartOffsetMs(regions.length - 1) + ANIMATION_TIMING.regionMs : 0;
    schedule(playNext, placementDelay + regionBeat);
  }

  return {
    ghostMeeples: [],
    pendingScore: {},
    pendingCategories: {},
    queuedRegionKeys: [],
    scoreAnimationBatch: null,

    publishWithPresentation: (update, presentation) => {
      const { regions = [], finalScoring = false, meeplePlaced } = presentation ?? {};
      const placementDelay = meeplePlaced === undefined || finalScoring ? 0
        : meeplePlaced ? ANIMATION_TIMING.meepleBeatMs : ANIMATION_TIMING.tileBeatMs;
      if ((!regions.length && !placementDelay) || (typeof document !== 'undefined' && document.hidden)) {
        set(update);
        return;
      }
      const ghosts: GhostMeeple[] = [];
      for (const region of regions) {
        const shownFor = new Set<string>();
        for (const meeple of region.meeples) {
          const showPoints = region.winners.includes(meeple.playerId) && !shownFor.has(meeple.playerId);
          if (showPoints) shownFor.add(meeple.playerId);
          ghosts.push({
            ...meeple,
            id: `${region.rootKey}|${meeple.tileKey}`,
            regionKey: region.rootKey,
            points: showPoints ? region.points : undefined,
            status: 'waiting',
          });
        }
      }

      // Подписчики Zustand синхронны. Объявляем очередь занятой до публикации,
      // но запускаем эффекты только после того, как доска и визуальные дельты видны вместе.
      const publishedGeneration = generation;
      const start = !running;
      running = true;
      queue.push({ regions, finalScoring, placementDelay });
      set(state => ({
        ...update,
        ...changeScores(state, regions, 1),
        ghostMeeples: [...state.ghostMeeples, ...ghosts],
        queuedRegionKeys: [...state.queuedRegionKeys, ...regions.map(region => region.rootKey)],
      }));
      if (start && publishedGeneration === generation) playNext();
    },

    whenScoreAnimationsIdle: () =>
      !running ? Promise.resolve(true) : new Promise<boolean>(resolve => { waiters.push(resolve); }),
    skipScoreAnimations: () => clearAll(true),
    resetScoreAnimations: update => clearAll(false, update),
  };
};
