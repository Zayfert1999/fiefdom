/** Размеры прямоугольных камней и столбиков в долях номинальной ширины дороги. */
export interface RoadCurbParams {
  enabled: boolean;
  blockLengthRatio: number;
  widthRatio: number;
  heightRatio: number;
  gapRatio: number;
  lengthVariation: number;
  heightVariation: number;
}

export interface RoadBollardParams {
  enabled: boolean;
  heightRatio: number;
  endClearanceRatio: number;
}

export const ROAD_CURB_LIMITS = {
  blockLengthRatio: [0.15, 0.8], widthRatio: [0.05, 0.2], heightRatio: [0.04, 0.25],
  gapRatio: [0.005, 0.06], lengthVariation: [0, 0.25], heightVariation: [0, 0.3],
} as const;
export const ROAD_BOLLARD_LIMITS = { heightRatio: [0.2, 0.9], endClearanceRatio: [0.2, 1.5] } as const;
