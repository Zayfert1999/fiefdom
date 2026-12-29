/** Общая палитра Painterly для доски, воды, пропсов и городских щитов. */
import type { MeshSurface } from '@/geometry/tile/tileMesh';

import rawPalette from './renderPalette.json';
import { configColor, configRecord, validateConfigShape } from '../configValidation';

const label = '';

const paletteShape = {
  grass: label,
  foliage: label,
  conifer: label,
  cityEarth: label,
  water: label,
  stone: label,
  roof: label,
  roadUnfinished: label,
  roadCompleted: label,
  houseWall: label,
  recess: label,
  wood: label,
  lightWood: label,
  background: label,
  boardFloor: label,
  grid: label,
  axis: label,
  boardEdge: label,
  previewBorder: label,
  previewBorderHover: label,
  lighting: { sky: label, ground: label, sun: label },
  shield: { rim: label, face: label },
  roofVariants: [label, label, label]
};

type RenderPalette = typeof paletteShape;

export function parseRenderPalette(input: unknown): RenderPalette {
  validateConfigShape(input, paletteShape, 'renderPalette');
  function validateColors(section: unknown, path: string): void {
    if (configRecord(section)) {
      for (const [key, value] of Object.entries(section)) validateColors(value, path + '.' + key);
    } else if (Array.isArray(section)) {
      section.forEach((value, i) => validateColors(value, path + '.' + i));
    } else if (typeof section === 'string') {
      configColor(section, path);
    }
  }
  validateColors(input, 'renderPalette');
  return input as RenderPalette;
}

export const PAINTERLY_PALETTE = parseRenderPalette(rawPalette);

/** Низины холоднее и насыщеннее, вершины чуть теплее базовой травы. */
export const FIELD_HEIGHT_TINT = { low: '#647f44', high: '#7c9653' } as const;

export const PAINTERLY_TILE_COLORS = {
  base: PAINTERLY_PALETTE.cityEarth,
  field: PAINTERLY_PALETTE.grass,
  road: PAINTERLY_PALETTE.roadUnfinished,
  plaza: PAINTERLY_PALETTE.roadCompleted,
  city: PAINTERLY_PALETTE.cityEarth,
  monastery: PAINTERLY_PALETTE.stone,
} satisfies Record<MeshSurface, string>;
