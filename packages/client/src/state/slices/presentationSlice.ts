/** Показывает применённые оценки регионов, временные счётчики HUD и визуальных миплов. */
import type { StateCreator } from 'zustand';
import type { GameStore } from '../useGameStore';
import type { CompletedRegion, RegionMeeple } from '@fiefdom/shared/game/scoring';
import type { FeatureType } from '@fiefdom/shared/game/types';
import {
  ANIMATION_TIMING, FINAL_SCORING_TIMING, finalRegionStartOffsetMs, regionStartOffsetMs,
} from '@fiefdom/shared/game/animationTiming';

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
  scoreAnimationBatchIsFinal: boolean;
  finalScoringInProgress: boolean;
  publishWithPresentation: (
    update: Partial<GameStore>,
    presentation?: {
      regions: readonly CompletedRegion[];
      finalScoring?: boolean;
      meeplePlaced?: boolean;
      placementStartedAt?: number;
    },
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

const finalScoringOrder: Record<FeatureType, number> = { road: 0, city: 1, monastery: 2, field: 3 };
const idlePresentation = {
  ghostMeeples: [], pendingScore: {}, pendingCategories: {}, queuedRegionKeys: [],
  completionAnimations: [], scoreAnimationBatch: null, scoreAnimationBatchIsFinal: false,
  finalScoringInProgress: false, placementAnimation: null,
};

export const createPresentationSlice: StateCreator<GameStore, [], [], PresentationSlice> = (set) => {
  const queue: AnimationBatch[] = [];
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let running = false;
  let playingPlacementOnly = false;
  let completionPauseUntil = 0;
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
    playingPlacementOnly = false;
    completionPauseUntil = 0;
    settleWaiters(completed);
    set({ ...idlePresentation, ...update });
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
      set(idlePresentation);
      return;
    }
    const batchGeneration = generation;
    const { regions, finalScoring, placementDelay } = batch;
    const timing = finalScoring ? FINAL_SCORING_TIMING : ANIMATION_TIMING;
    const offsetMs = (index: number) => finalScoring
      ? finalRegionStartOffsetMs(index, regions.length)
      : regionStartOffsetMs(index);
    const delay = finalScoring ? Math.max(0, completionPauseUntil - Date.now()) : placementDelay;
    completionPauseUntil = 0;
    playingPlacementOnly = !regions.length && placementDelay > 0;
    if (regions.length) set({ scoreAnimationBatch: regions, scoreAnimationBatchIsFinal: finalScoring });
    const batchStartTime = Date.now();
    for (const [index, region] of regions.entries()) {
      if (batchGeneration !== generation) return;
      const key = region.rootKey;
      const start = delay + offsetMs(index);
      schedule(() => set(state => ({
        completionAnimations: [...state.completionAnimations, { region, startTime: batchStartTime + start, ...(finalScoring ? { finalScoring } : {}), scoreRevealed: false }],
        queuedRegionKeys: state.queuedRegionKeys.filter(k => k !== key),
        ghostMeeples: state.ghostMeeples.map(g => g.regionKey === key ? { ...g, status: 'active' as const } : g),
      })), start);
      if (batchGeneration !== generation) return;
      schedule(() => set(state => ({
        ...changeScores(state, [region], -1),
        completionAnimations: state.completionAnimations.map(a => a.region === region ? { ...a, scoreRevealed: true } : a),
      })), start + timing.regionMs * timing.scoreRevealFraction);
      if (region.meeples.length) {
        schedule(() => set(state => ({
          completionAnimations: state.completionAnimations.map(a => a.region === region ? { ...a, returnStarted: true } : a),
        })), start + timing.regionMs * timing.meepleReturnFraction);
      }
      schedule(() => set(state => ({
        completionAnimations: state.completionAnimations.filter(a => a.region !== region),
        ghostMeeples: state.ghostMeeples.filter(g => g.regionKey !== key),
      })), start + timing.regionMs);
    }
    if (batchGeneration !== generation) return;
    const regionBeat = regions.length ? offsetMs(regions.length - 1) + timing.regionMs : 0;
    schedule(() => {
      playingPlacementOnly = false;
      if (!finalScoring && regions.length) {
        completionPauseUntil = Date.now() + ANIMATION_TIMING.finalScoringDelayMs;
      }
      playNext();
    }, delay + regionBeat);
  }

  return {
    ...idlePresentation,

    publishWithPresentation: (update, presentation) => {
      const { finalScoring = false, meeplePlaced, placementStartedAt } = presentation ?? {};
      const source = presentation?.regions ?? [];
      const placementMs = meeplePlaced === undefined || finalScoring ? 0
        : meeplePlaced ? ANIMATION_TIMING.meepleBeatMs : ANIMATION_TIMING.tileBeatMs;
      const placementElapsed = placementStartedAt === undefined ? 0 : Date.now() - placementStartedAt;
      const placementDelay = Math.max(0, placementMs - placementElapsed);
      if (typeof document !== 'undefined' && document.hidden) {
        clearAll(true, { ...update, placementAnimation: null });
        return;
      }
      if (!source.length && !placementDelay) {
        set(finalScoring && running ? { ...update, finalScoringInProgress: true } : update);
        return;
      }
      const regions = finalScoring
        ? [...source].sort((a, b) => finalScoringOrder[a.type] - finalScoringOrder[b.type])
        : source;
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
        finalScoringInProgress: finalScoring || state.finalScoringInProgress,
        // Пока падает последний тайл, камера может начать общий обзор.
        ...(finalScoring && playingPlacementOnly
          ? { scoreAnimationBatch: regions, scoreAnimationBatchIsFinal: true }
          : {}),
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
