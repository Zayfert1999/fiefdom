/** Длительности этапов показа, общие для клиента и серверной паузы между ходами. */
export const ANIMATION_TIMING = {
  tileBeatMs: 700,
  meepleBeatMs: 1000,
  regionMs: 3000,
  regionStaggerMs: 180,
  maxRegionStaggerMs: 500,
  scoreRevealFraction: 0.25,
  meepleReturnFraction: 0.32,
} as const;

export const regionStartOffsetMs = (index: number): number =>
  Math.min(index * ANIMATION_TIMING.regionStaggerMs, ANIMATION_TIMING.maxRegionStaggerMs);

export function resolutionDurationMs(opts: { meeplePlaced: boolean; regionCount: number }): number {
  const placement = opts.meeplePlaced ? ANIMATION_TIMING.meepleBeatMs : ANIMATION_TIMING.tileBeatMs;
  return placement + (opts.regionCount ? ANIMATION_TIMING.regionMs + regionStartOffsetMs(opts.regionCount - 1) : 0);
}
