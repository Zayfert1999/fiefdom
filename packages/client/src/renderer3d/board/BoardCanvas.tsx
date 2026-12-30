/** Холст доски, который выбирает качество рендера и управляет общими материалами. */
import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useLayoutEffect,
  useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { Canvas, useStore, type CanvasProps, type RootState } from '@react-three/fiber';
import { WebGLRenderer, type WebGLRendererParameters } from 'three';
import { BoardLights } from '../lighting/BoardLights';
import { createShadowInvalidation, ShadowInvalidationContext, type ShadowDiagnostics } from '../lighting/shadowInvalidation';
import { UnitContactShadowMaterial } from '../lighting/contactShadows/UnitContactShadow';
import { boardVignette } from './boardVignette';
import { useDeviceSettings } from '@/state/graphicsSettings';
import { usePageHidden } from '@/app/usePageHidden';
import { RENDER_PARAMS, type RenderParams, type VisualParams } from '../config/renderParams';
import { PAINTERLY_PALETTE } from '../../theme/renderPalette';
import { BoardSurfaceMaterialsContext, createBoardSurfaceMaterials } from '../materials/surfaceMaterials';
import { ErrorFallback } from '@/ui/common/ErrorBoundary';
import { observeBoardSafeArea } from '../camera/useCameraSafeArea';
import { useBoardRecovery } from './useBoardRecovery';
import { contextStatus } from '../rendererStats';
import { logger } from '@/utils/logger';
import styles from './BoardCanvas.module.css';

const COMPACT_DISPLAY = '(max-width: 760px), (pointer: coarse) and (max-width: 1200px)';
const isCompactDisplay = () => window.matchMedia(COMPACT_DISPLAY).matches;
export const BoardVisualOverridesContext = createContext<{
  params: VisualParams & Partial<Pick<RenderParams, 'lighting' | 'shadows'>>;
  dynamicShadows: boolean;
  aoMask: boolean;
  cacheShadows?: boolean;
  shadowDiagnostics?: ShadowDiagnostics;
  showContactSamples?: boolean;
} | null>(null);
const BoardAmbientOcclusion = lazy(() => import('../postprocessing/BoardAmbientOcclusion')
  .then(module => ({ default: module.BoardAmbientOcclusion }))
  .catch((error: unknown) => {
    logger.warn('renderer', 'board-ao-load-failed', 'Не удалось загрузить N8AO. Включена прямая отрисовка доски', { error });
    return { default: () => null };
  }));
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

function BoardControllers({ attach, materials, visual, diagnostics }: {
  attach: Attach;
  materials: ReturnType<typeof createBoardSurfaceMaterials>;
  visual: VisualParams;
  diagnostics: ShadowDiagnostics;
}) {
  const store = useStore();
  useLayoutEffect(() => attach(store.getState()), [attach, store]);
  useLayoutEffect(() => diagnostics.connect(store.getState().invalidate), [diagnostics, store]);
  useLayoutEffect(() => {
    materials.updateShading(visual);
    store.getState().invalidate();
  }, [materials, store, visual]);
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
  const deviceAO = useDeviceSettings(state => state.ambientOcclusion);
  const overrides = useContext(BoardVisualOverridesContext);
  const visual = overrides?.params ?? RENDER_PARAMS;
  const quality = compact ? RENDER_PARAMS.quality.mobile : RENDER_PARAMS.quality.desktop;
  const renderShadows = shadows && (overrides?.dynamicShadows ?? dynamicShadows);
  const ao = visual.ambientOcclusion;
  const renderAO = overrides ? ao.enabled : deviceAO;
  const [invalidation] = useState(createShadowInvalidation);
  const diagnostics = overrides?.shadowDiagnostics ?? invalidation;
  const vignette = visual.vignette.enabled ? boardVignette(visual.vignette) : undefined;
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
      className={vignette ? styles.vignette : undefined}
      style={{ background: PAINTERLY_PALETTE.background, '--board-vignette': vignette } as CSSProperties}
    >
      <BoardSurfaceMaterialsContext.Provider value={materials}>
        <ShadowInvalidationContext.Provider value={diagnostics}>
          <UnitContactShadowMaterial config={visual.unitContactShadows}>
            <BoardControllers attach={attach} materials={materials} visual={visual} diagnostics={diagnostics} />
            <color attach="background" args={[PAINTERLY_PALETTE.background]} />
            {children}
            <BoardLights shadowSize={quality.shadowSize} shadows={renderShadows} bounds={shadowBounds}
              sunParams={visual.lighting?.sun} hemisphereIntensity={visual.lighting?.hemisphere.intensity}
              shadowParams={visual.shadows}
              cacheShadows={overrides?.cacheShadows} shadowHz={compact ? RENDER_PARAMS.quality.mobile.shadowHz : undefined} />
            {renderAO && <Suspense fallback={null}>
              <BoardAmbientOcclusion settings={ao} profile={compact ? ao.mobile : ao.desktop}
                mask={overrides?.aoMask ?? false} />
            </Suspense>}
          </UnitContactShadowMaterial>
        </ShadowInvalidationContext.Provider>
      </BoardSurfaceMaterialsContext.Provider>
    </Canvas>
  );
}
