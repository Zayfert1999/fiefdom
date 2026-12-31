/** Длительности этапов показа, общие для клиента и серверной паузы между ходами. */
import type { ScoreReason } from './scoreCategories';

export const ANIMATION_TIMING = {
  tileBeatMs: 700,
  meepleBeatMs: 1000,
  regionMs: 3000,
  regionStaggerMs: 180,
  maxRegionStaggerMs: 500,
  scoreRevealFraction: 0.25,
  meepleReturnFraction: 0.32,
  finalScoringDelayMs: 500,
} as const;

export const FINAL_SCORING_TIMING = {
  regionMs: 2000,
  regionStaggerMs: 350,
  maxRegionStaggerMs: 6000,
  scoreRevealFraction: ANIMATION_TIMING.scoreRevealFraction,
  meepleReturnFraction: ANIMATION_TIMING.meepleReturnFraction,
} as const;

export const RECALL_TIMING = {
  regionMs: 1200,
  scoreRevealFraction: 0.18,
  meepleReturnFraction: 0.28,
} as const;

export function scorePresentationTiming(reason?: ScoreReason, finalScoring = false) {
  if (finalScoring) return FINAL_SCORING_TIMING;
  return reason === 'recall' ? RECALL_TIMING : ANIMATION_TIMING;
}

const regionStartOffsetMs = (index: number): number =>
  Math.min(index * ANIMATION_TIMING.regionStaggerMs, ANIMATION_TIMING.maxRegionStaggerMs);

function finalRegionStartOffsetMs(index: number, count: number): number {
  const { regionStaggerMs, maxRegionStaggerMs } = FINAL_SCORING_TIMING;
  // Уплотняем всю группу, чтобы регионы у границы лимита стартовали по очереди.
  const interval = count > 1 ? Math.min(regionStaggerMs, maxRegionStaggerMs / (count - 1)) : 0;
  return Math.round(index * interval);
}

export const placementBeatMs = (unitPlaced: boolean): number =>
  unitPlaced ? ANIMATION_TIMING.meepleBeatMs : ANIMATION_TIMING.tileBeatMs;

export function scorePresentationSchedule<T extends { reason?: ScoreReason }>(regions: readonly T[], finalScoring = false) {
  return regions.map((region, index) => {
    const offsetMs = finalScoring ? finalRegionStartOffsetMs(index, regions.length) : regionStartOffsetMs(index);
    const timing = scorePresentationTiming(region.reason, finalScoring);
    return { region, offsetMs, timing, endMs: offsetMs + timing.regionMs };
  });
}

export function resolutionDurationMs(opts: { unitPlaced: boolean; regions: readonly { reason?: ScoreReason }[] }): number {
  // В смешанной группе последней может начаться короткая анимация отзыва.
  return placementBeatMs(opts.unitPlaced) + Math.max(0, ...scorePresentationSchedule(opts.regions).map(entry => entry.endMs));
}
