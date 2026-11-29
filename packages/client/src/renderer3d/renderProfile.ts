import { createContext, useContext } from 'react';

export type RenderProfile = 'classic' | 'painterly';

export const RenderProfileContext = createContext<{ profile: RenderProfile; toggle?: () => void }>({ profile: 'classic' });
export const useRenderProfile = () => useContext(RenderProfileContext).profile;

export const PAINTERLY_QUALITY = {
  desktop: { dpr: 1.5, shadowSize: 2048 },
  mobile: { dpr: 1.25, shadowSize: 1024 },
} as const;

export const PAINTERLY_LIGHT = {
  exposure: 1.15,
  sky: '#e0ecff',
  ground: '#998b74',
  fillIntensity: 1.05,
  sun: '#ffe3b5',
  sunIntensity: 1.8,
  sunDirection: [-1.2, 1.8, 0.95],
  shadowDepthOffset: 0.025,
  shadowNormalBias: 0.035,
  shadowIntensity: 0.87,
} as const;
