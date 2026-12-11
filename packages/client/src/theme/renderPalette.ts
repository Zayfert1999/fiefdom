/** Общая палитра Painterly для доски, природных пропсов и карточек. */
import type { MeshSurface } from '@/geometry/tile/tileMesh';

import rawPalette from './renderPalette.json';
import { configColor, configRecord, validateConfigShape } from '../configValidation';

export function parseRenderPalette(input: unknown): typeof rawPalette {
  validateConfigShape(input, rawPalette, 'renderPalette');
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
  return input as typeof rawPalette;
}

export const PAINTERLY_PALETTE = parseRenderPalette(rawPalette);

export const PAINTERLY_TILE_COLORS = {
  base: PAINTERLY_PALETTE.cityEarth,
  field: PAINTERLY_PALETTE.grass,
  road: PAINTERLY_PALETTE.roadUnfinished,
  plaza: PAINTERLY_PALETTE.roadCompleted,
  city: PAINTERLY_PALETTE.cityEarth,
  monastery: PAINTERLY_PALETTE.stone,
} satisfies Record<MeshSurface, string>;
