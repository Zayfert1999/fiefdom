/** Общие контуры и оформление щита для SVG и 3D. */
import { PAINTERLY_PALETTE } from './renderPalette';

export const SHIELD_ARTWORK = {
  width: 90,
  height: 108,
  ...PAINTERLY_PALETTE.shield,
} as const;

/** Silhouettes in the same coordinates for the SVG and the world marker. */
export const SHIELD_RIM = { inset: 0, top: 0, shoulderInset: 4, shoulder: 49, curve: 84, tip: 108 };
export const SHIELD_INSET = { inset: 8, top: 8, shoulderInset: 12, shoulder: 48, curve: 77, tip: 99 };
export const SHIELD_FACE = { inset: 10, top: 10, shoulderInset: 14, shoulder: 48, curve: 75, tip: 96 };

export type ShieldOutline = typeof SHIELD_RIM;

export function shieldPath({ inset, top, shoulderInset, shoulder, curve, tip }: ShieldOutline): string {
  const right = SHIELD_ARTWORK.width - inset;
  const center = SHIELD_ARTWORK.width / 2;
  const rightShoulder = SHIELD_ARTWORK.width - shoulderInset;
  return `M${inset} ${top}H${right}L${rightShoulder} ${shoulder}Q${rightShoulder} ${curve} ${center} ${tip}Q${shoulderInset} ${curve} ${shoulderInset} ${shoulder}Z`;
}
