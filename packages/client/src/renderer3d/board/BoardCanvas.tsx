/** Холст доски, который выбирает качество рендера и управляет общими материалами. */
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { Canvas, type CanvasProps } from '@react-three/fiber';
import { BoardLights } from '../lighting/BoardLights';
import { BOARD_LIGHT, BOARD_QUALITY } from './boardRenderSettings';
import { PAINTERLY_PALETTE } from '../../theme/renderPalette';
import { BoardSurfaceMaterialsContext, createBoardSurfaceMaterials } from '../materials/surfaceMaterials';

const COMPACT_DISPLAY = '(max-width: 760px), (pointer: coarse) and (max-width: 1200px)';
const isCompactDisplay = () => window.matchMedia(COMPACT_DISPLAY).matches;
function subscribeToDisplay(callback: () => void) {
  const query = window.matchMedia(COMPACT_DISPLAY);
  query.addEventListener('change', callback);
  return () => query.removeEventListener('change', callback);
}

interface BoardCanvasProps extends Pick<CanvasProps, 'camera' | 'children' | 'frameloop' | 'onCreated'> {
  shadows?: boolean;
  shadowBounds?: { width: number; depth: number };
}

const RENDERER = { toneMappingExposure: BOARD_LIGHT.exposure };

export function BoardCanvas({ children, shadowBounds, shadows = true, ...props }: BoardCanvasProps) {
  const compact = useSyncExternalStore(subscribeToDisplay, isCompactDisplay);
  const quality = compact ? BOARD_QUALITY.mobile : BOARD_QUALITY.desktop;
  const materials = useMemo(() => createBoardSurfaceMaterials(), []);
  useEffect(() => () => materials.dispose(), [materials]);

  return (
    <Canvas
      {...props}
      shadows={shadows ? 'soft' : false}
      dpr={[1, quality.dpr]}
      gl={RENDERER}
      style={{ background: PAINTERLY_PALETTE.background }}
    >
      <BoardSurfaceMaterialsContext.Provider value={materials}>
        <color attach="background" args={[PAINTERLY_PALETTE.background]} />
        {children}
        <BoardLights shadowSize={quality.shadowSize} shadows={shadows} bounds={shadowBounds} />
      </BoardSurfaceMaterialsContext.Provider>
    </Canvas>
  );
}
