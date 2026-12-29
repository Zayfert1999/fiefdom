/** Холст доски, который выбирает качество рендера и управляет общими материалами. */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { Canvas, useStore, type CanvasProps, type RootState } from '@react-three/fiber';
import { WebGLRenderer, type WebGLRendererParameters } from 'three';
import { BoardLights } from '../lighting/BoardLights';
import { useDeviceSettings } from '@/state/graphicsSettings';
import { usePageHidden } from '@/app/usePageHidden';
import { RENDER_PARAMS } from '../config/renderParams';
import { PAINTERLY_PALETTE } from '../../theme/renderPalette';
import { BoardSurfaceMaterialsContext, createBoardSurfaceMaterials } from '../materials/surfaceMaterials';
import { ErrorFallback } from '@/ui/common/ErrorBoundary';
import { observeBoardSafeArea } from '../camera/useCameraSafeArea';
import { useBoardRecovery } from './useBoardRecovery';
import { contextStatus } from '../rendererStats';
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
type Attach = (state: RootState) => () => void;

function RecoveryListener({ attach }: { attach: Attach }) {
  const store = useStore();
  useLayoutEffect(() => attach(store.getState()), [attach, store]);
  return null;
}
export function BoardCanvas({ frameloop = 'always', ...props }: BoardCanvasProps) {
  const hidden = usePageHidden();
  const { attach, key, creationFailed, failed, suspended, retry } = useBoardRecovery();
  if (failed) return <BoardError retry={retry} />;
  return <BoardSurface key={key} {...props}
    frameloop={suspended || hidden ? 'never' : frameloop} attach={attach} creationFailed={creationFailed} />;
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
      <ErrorFallback kind="board" retry={retry} />
    </div>
  );
}

function BoardSurface({ children, shadowBounds, shadows = true, attach, creationFailed, ...props }: BoardCanvasProps & {
  attach: Attach;
  creationFailed: (error: unknown, statusMessage: string) => void;
}) {
  const compact = useSyncExternalStore(subscribeToDisplay, isCompactDisplay);
  const dynamicShadows = useDeviceSettings(state => state.dynamicShadows);
  const quality = compact ? RENDER_PARAMS.quality.mobile : RENDER_PARAMS.quality.desktop;
  const renderShadows = shadows && dynamicShadows;
  const materials = useMemo(() => createBoardSurfaceMaterials(), []);
  useEffect(() => () => materials.dispose(), [materials]);
  const renderer = useRef<WebGLRenderer | null>(null);
  useEffect(() => () => {
    const gl = renderer.current;
    // StrictMode повторяет эффекты на живом холсте. Снимаем обработчики Three
    // только после фактического удаления canvas, иначе штатный restore не сработает.
    queueMicrotask(() => { if (gl && !gl.domElement.isConnected) gl.dispose(); });
  }, []);
  const createRenderer = useCallback((defaults: WebGLRendererParameters) => {
    if (renderer.current) return renderer.current;
    const canvas = defaults.canvas;
    let statusMessage = '';
    const onCreationError = (event: Event) => { statusMessage = contextStatus(event); };
    canvas?.addEventListener('webglcontextcreationerror', onCreationError);
    try {
      renderer.current = new WebGLRenderer(defaults);
      renderer.current.toneMappingExposure = RENDERER.toneMappingExposure;
      return renderer.current;
    } catch (error) {
      creationFailed(error, statusMessage);
      throw error;
    } finally {
      canvas?.removeEventListener('webglcontextcreationerror', onCreationError);
    }
  }, [creationFailed]);

  return (
    <Canvas
      {...props}
      shadows={renderShadows ? 'soft' : false}
      dpr={[1, quality.dpr]}
      gl={createRenderer}
      style={{ background: PAINTERLY_PALETTE.background }}
    >
      <BoardSurfaceMaterialsContext.Provider value={materials}>
        <RecoveryListener attach={attach} />
        <color attach="background" args={[PAINTERLY_PALETTE.background]} />
        {children}
        <BoardLights shadowSize={quality.shadowSize} shadows={renderShadows} bounds={shadowBounds}
          shadowHz={compact ? RENDER_PARAMS.quality.mobile.shadowHz : undefined} />
      </BoardSurfaceMaterialsContext.Provider>
    </Canvas>
  );
}
