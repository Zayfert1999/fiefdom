/** Общая палитра Painterly для доски, природных пропсов и карточек. */
import type { MeshSurface } from '@/geometry/tile/tileMesh';

export const PAINTERLY_PALETTE = {
  grass: '#718d50',
  foliage: '#78823d',
  conifer: '#405c37',
  cityEarth: '#8c704b',
  stone: '#ada58e',
  roof: '#a45b3d',
  roadUnfinished: '#b49a73',
  roadCompleted: '#c2b18b',
  houseWall: '#c6b99a',
  recess: '#493729',
  wood: '#76583C',
  lightWood: '#B38450',
  background: '#30352f',
  boardFloor: '#3b473e',
  grid: '#434b41',
  axis: '#474e45',
  boardEdge: '#a66a55',
  previewBorder: '#cfb582',
  previewBorderHover: '#f0d7a5',
} as const;

export const PAINTERLY_TILE_COLORS = {
  base: PAINTERLY_PALETTE.cityEarth,
  field: PAINTERLY_PALETTE.grass,
  road: PAINTERLY_PALETTE.roadUnfinished,
  plaza: PAINTERLY_PALETTE.roadCompleted,
  city: PAINTERLY_PALETTE.cityEarth,
  monastery: PAINTERLY_PALETTE.stone,
} satisfies Record<MeshSurface, string>;
