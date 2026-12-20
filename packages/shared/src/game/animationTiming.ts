/** Длительности этапов показа, общие для клиента и серверной паузы между ходами. */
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

export const regionStartOffsetMs = (index: number): number =>
  Math.min(index * ANIMATION_TIMING.regionStaggerMs, ANIMATION_TIMING.maxRegionStaggerMs);

export function finalRegionStartOffsetMs(index: number, count: number): number {
  const { regionStaggerMs, maxRegionStaggerMs } = FINAL_SCORING_TIMING;
  // Уплотняем всю группу, чтобы регионы у границы лимита стартовали по очереди.
  const interval = count > 1 ? Math.min(regionStaggerMs, maxRegionStaggerMs / (count - 1)) : 0;
  return Math.round(index * interval);
}

export function resolutionDurationMs(opts: { meeplePlaced: boolean; regionCount: number }): number {
  const placement = opts.meeplePlaced ? ANIMATION_TIMING.meepleBeatMs : ANIMATION_TIMING.tileBeatMs;
  return placement + (opts.regionCount ? ANIMATION_TIMING.regionMs + regionStartOffsetMs(opts.regionCount - 1) : 0);
}
