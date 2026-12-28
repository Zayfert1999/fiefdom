/** Показывает применённые оценки регионов, временные счётчики HUD и визуальных миплов. */
import type { StateCreator } from 'zustand';
import type { GameStore } from '../useGameStore';
import type { LastPlacedTile } from '../types';
import type { CompletedRegion, RegionPlacedUnit } from '@fiefdom/shared/game/scoring';
import type { RegionType } from '@fiefdom/shared/game/types';
import { getCategoryPoints, type ScoreBreakdown } from '@fiefdom/shared/game/scoreCategories';
import type { UnitTypeId } from '@fiefdom/shared/game/unitRegistry';
import {
  ANIMATION_TIMING, placementBeatMs, scorePresentationSchedule,
} from '@fiefdom/shared/game/animationTiming';

export interface GhostMeeple extends RegionPlacedUnit {
  regionKey: string;
  points?: number;
  status: 'waiting' | 'active';
}

export function countPendingUnitReturns(ghosts: readonly RegionPlacedUnit[]) {
  const pending = new Map<string, Map<UnitTypeId, number>>();
  for (const { playerId, unitType } of ghosts) {
    const counts = pending.get(playerId) ?? new Map<UnitTypeId, number>();
    counts.set(unitType, (counts.get(unitType) ?? 0) + 1);
    pending.set(playerId, counts);
  }
  return pending;
}

type PendingCategories = Record<string, ScoreBreakdown>;

/** Храним время раскрытия только для актуальных маркеров игроков. */
export function withTileMarkerStart(
  previous: ReadonlyMap<string, number>, marks: ReadonlyMap<string, LastPlacedTile>,
  tile: Pick<LastPlacedTile, 'x' | 'y'>, startedAt: number,
): ReadonlyMap<string, number> {
  const starts = new Map<string, number>();
  for (const { x, y } of marks.values()) {
    const key = `${x},${y}`;
    const time = previous.get(key);
    if (time !== undefined) starts.set(key, time);
  }
  starts.set(`${tile.x},${tile.y}`, startedAt);
  return starts;
}

export interface PresentationSlice {
  tileMarkerStarts: ReadonlyMap<string, number>;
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

const finalScoringOrder: Record<RegionType, number> = { road: 0, city: 1, monastery: 2, garden: 3, field: 4 };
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
    set({ ...idlePresentation, tileMarkerStarts: new Map(), ...update });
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
        const category = region.category ?? region.type;
        const categories = pendingCategories[winner];
        pendingCategories[winner] = { ...categories, [category]: getCategoryPoints(categories, category) + points };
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
    const timeline = scorePresentationSchedule(regions, finalScoring);
    const delay = finalScoring ? Math.max(0, completionPauseUntil - Date.now()) : placementDelay;
    completionPauseUntil = 0;
    playingPlacementOnly = !regions.length && placementDelay > 0;
    if (regions.length) set({ scoreAnimationBatch: regions, scoreAnimationBatchIsFinal: finalScoring });
    const batchStartTime = Date.now();
    for (const { region, offsetMs, timing, endMs } of timeline) {
      if (batchGeneration !== generation) return;
      const key = region.rootKey;
      const start = delay + offsetMs;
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
      })), delay + endMs);
    }
    if (batchGeneration !== generation) return;
    const regionBeat = Math.max(0, ...timeline.map(entry => entry.endMs));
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
    tileMarkerStarts: new Map(),

    publishWithPresentation: (update, presentation) => {
      const { finalScoring = false, meeplePlaced, placementStartedAt } = presentation ?? {};
      const source = presentation?.regions ?? [];
      const placementMs = meeplePlaced === undefined || finalScoring ? 0
        : placementBeatMs(meeplePlaced);
      const placementElapsed = placementStartedAt === undefined ? 0 : Date.now() - placementStartedAt;
      const placementDelay = Math.max(0, placementMs - placementElapsed);
      if (typeof document !== 'undefined' && document.hidden) {
        clearAll(true, { ...update, placementAnimation: null, tileMarkerStarts: new Map() });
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
