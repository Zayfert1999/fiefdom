/** Холст доски, который выбирает качество рендера и управляет общими материалами. */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { Canvas, useStore, type CanvasProps, type RootState } from '@react-three/fiber';
import { WebGLRenderer, type WebGLRendererParameters } from 'three';
import { BoardLights } from '../lighting/BoardLights';
import { RENDER_PARAMS } from '../config/renderParams';
import { PAINTERLY_PALETTE } from '../../theme/renderPalette';
import { BoardSurfaceMaterialsContext, createBoardSurfaceMaterials } from '../materials/surfaceMaterials';
import { ErrorFallback } from '@/ui/common/ErrorBoundary';
import { observeBoardSafeArea } from '../camera/useCameraSafeArea';
import { useBoardRecovery } from './useBoardRecovery';
import styles from './BoardCanvas.module.css';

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

const RENDERER = RENDER_PARAMS.renderer;

function RecoveryListener({ attach }: { attach: (state: RootState) => () => void }) {
  const store = useStore();
  useLayoutEffect(() => attach(store.getState()), [attach, store]);
  return null;
}

export function BoardCanvas({ frameloop = 'always', ...props }: BoardCanvasProps) {
  const { attach, canvas, creationFailed, failed, suspended, retry } = useBoardRecovery(frameloop);
  if (failed) return <BoardError retry={retry} />;
  if (canvas === null) return null;
  return <BoardSurface key={canvas} {...props} frameloop={suspended ? 'never' : frameloop} attach={attach}
    creationFailed={creationFailed} />;
}

function BoardError({ retry }: { retry: () => void }) {
  const container = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = container.current;
    const board = element?.closest<HTMLElement>('.board-3d');
    if (!element || !board) return;
    return observeBoardSafeArea(board, ({ top, bottom }) => {
      element.style.insetBlock = `${(1 - top) * 50}% ${(1 + bottom) * 50}%`;
    }, true);
  }, []);

  return (
    <div ref={container} className={styles.failure}>
      <ErrorFallback name="игровое поле" message="Графический контекст недоступен." retry={retry} />
    </div>
  );
}

function BoardSurface({ children, shadowBounds, shadows = true, attach, creationFailed, ...props }: BoardCanvasProps & {
  attach: (state: RootState) => () => void;
  creationFailed: (error: unknown) => void;
}) {
  const compact = useSyncExternalStore(subscribeToDisplay, isCompactDisplay);
  const quality = compact ? RENDER_PARAMS.quality.mobile : RENDER_PARAMS.quality.desktop;
  const materials = useMemo(() => createBoardSurfaceMaterials(), []);
  useEffect(() => () => materials.dispose(), [materials]);
  const renderer = useRef<WebGLRenderer | null>(null);
  const createRenderer = useCallback((defaults: WebGLRendererParameters) => {
    try {
      renderer.current ??= new WebGLRenderer(defaults);
      renderer.current.toneMappingExposure = RENDERER.toneMappingExposure;
      return renderer.current;
    } catch (error) {
      creationFailed(error);
      throw error;
    }
  }, [creationFailed]);

  return (
    <Canvas
      {...props}
      shadows={shadows ? 'soft' : false}
      dpr={[1, quality.dpr]}
      gl={createRenderer}
      style={{ background: PAINTERLY_PALETTE.background }}
    >
      <BoardSurfaceMaterialsContext.Provider value={materials}>
        <RecoveryListener attach={attach} />
        <color attach="background" args={[PAINTERLY_PALETTE.background]} />
        {children}
        <BoardLights shadowSize={quality.shadowSize} shadows={shadows} bounds={shadowBounds} />
      </BoardSurfaceMaterialsContext.Provider>
    </Canvas>
  );
}
