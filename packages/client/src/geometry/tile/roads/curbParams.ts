/** Размеры камней и столбиков в долях номинальной ширины дороги. */
export const DEFAULT_ROAD_CURBS = {
  enabled: true, blockLengthRatio: 0.4, widthRatio: 0.15, heightRatio: 0.1,
  gapRatio: 0.03, bevelRatio: 0.08, lengthVariation: 0.1, heightVariation: 0.08,
};
export const DEFAULT_ROAD_BOLLARDS = { enabled: true, heightRatio: 0.5, endClearanceRatio: 0.5 };

export type RoadCurbParams = typeof DEFAULT_ROAD_CURBS;
export type RoadBollardParams = typeof DEFAULT_ROAD_BOLLARDS;

export const ROAD_CURB_LIMITS = {
  blockLengthRatio: [0.15, 0.8], widthRatio: [0.05, 0.2], heightRatio: [0.04, 0.25],
  gapRatio: [0.005, 0.06], bevelRatio: [0, 0.2], lengthVariation: [0, 0.25], heightVariation: [0, 0.3],
} as const;
export const ROAD_BOLLARD_LIMITS = { heightRatio: [0.2, 0.9], endClearanceRatio: [0.2, 1.5] } as const;

export function resolveRoadDetails<T extends { enabled: boolean }>(
  defaults: T, limits: { [K in Exclude<keyof T, 'enabled'>]: readonly [number, number] }, input?: Partial<T>,
): T {
  const resolved = { ...defaults, enabled: typeof input?.enabled === 'boolean' ? input.enabled : defaults.enabled };
  for (const key of Object.keys(limits) as Exclude<keyof T, 'enabled'>[]) {
    const value = input?.[key];
    if (typeof value !== 'number' || !Number.isFinite(value)) continue;
    const [min, max] = limits[key];
    Object.assign(resolved, { [key]: Math.min(max, Math.max(min, value)) });
  }
  return resolved;
}
