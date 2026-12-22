/** Захватывает WebP из одного внеэкранного холста R3F, используя визуальные компоненты доски. */
import { Component, useLayoutEffect, type ReactNode } from 'react';
import { createRoot, extend, unmountComponentAtNode, useThree, type RootState } from '@react-three/fiber';
import * as THREE from 'three';
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import { getBundle, getTemplateBundle } from '@/assets/tileGeometry';
import { RENDER_PARAMS } from '../config/renderParams';
import { BoardLights } from '../lighting/BoardLights';
import { BoardSurfaceMaterialsContext, createBoardSurfaceMaterials } from '../materials/surfaceMaterials';
import { loadTileModels } from '../tiles/tileModelRegistry';
import { TileVisual3D } from '../tiles/TileVisual3D';
import type { TileBundle } from '@/geometry/tile/tileMesh';
import { thumbnailKey, ThumbnailContextError, TILE_THUMBNAIL_SIZE, type ThumbnailInput } from './thumbnailCache';
import { contextStatus, rendererStats } from '../rendererStats';
import { diagnosticSource, logger } from '@/utils/logger';

const CAPTURE_TIMEOUT_MS = 15_000;
const RESTORE_TIMEOUT_MS = 5000;
let rendererLifetime: Promise<void> | undefined;

export function createThumbnailCamera() {
  // Два пикселя по периметру оставляем под сглаживание, одинаково для всех тайлов.
  const half = TILE_SIZE / 2 * TILE_THUMBNAIL_SIZE / (TILE_THUMBNAIL_SIZE - 4);
  const camera = Object.assign(
    new THREE.OrthographicCamera(-half, half, half, -half, 1, TILE_SIZE * 8), { manual: true },
  );
  // В игре север направлен вдоль -Z. Для вертикального взгляда вектор
  // вверх камеры должен лежать в плоскости доски, иначе ракурс вырождается.
  camera.up.set(0, 0, -1);
  camera.position.set(0, TILE_SIZE * 3, 0);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  return camera;
}

class ShotBoundary extends Component<{
  children: ReactNode;
  reject: (error: unknown) => void;
}, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error) {
    this.props.reject(error);
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

interface ShotProps {
  bundle: TileBundle;
  input: ThumbnailInput;
  committed: (advance: RootState['advance']) => void;
  reject: (error: unknown) => void;
}

function Shot({ bundle, input, committed }: ShotProps) {
  const advance = useThree(state => state.advance);
  // К моменту layout-эффекта дочерние модели уже записали матрицы инстансов.
  useLayoutEffect(() => committed(advance), [advance, committed]);
  return <TileVisual3D bundle={bundle} templateId={input.id} seed={bundle.geometrySeed} thumbnail />;
}

function ThumbnailScene({ materials, shot }: {
  materials: ReturnType<typeof createBoardSurfaceMaterials>;
  shot?: ShotProps;
}) {
  // Материалы и свет принадлежат всей сцене. После захвата удаляем
  // только объекты конкретного тайла, сохраняя скомпилированные программы.
  return (
    <BoardSurfaceMaterialsContext.Provider value={materials}>
      <BoardLights shadowSize={0} shadows={false} />
      {shot && (
        <ShotBoundary key={thumbnailKey(shot.input)} reject={shot.reject}>
          <Shot {...shot} />
        </ShotBoundary>
      )}
    </BoardSurfaceMaterialsContext.Provider>
  );
}

function writeImage(pixels: Uint8Array, image: ImageData): void {
  const stride = image.width * 4;
  for (let y = 0; y < image.height; y++) {
    const row = y * stride;
    const sourceRow = (image.height - y - 1) * stride;
    image.data.set(pixels.subarray(sourceRow, sourceRow + stride), row);
    for (let x = row; x < row + stride; x += 4) {
      const alpha = image.data[x + 3];
      // WebGL отсчитывает строки снизу, а сглаженный край хранит цвет,
      // умноженный на покрытие пикселя. кодировщику нужен прямой альфа-канал.
      if (alpha === 0 || alpha === 255) continue;
      const scale = 255 / alpha;
      image.data[x] *= scale;
      image.data[x + 1] *= scale;
      image.data[x + 2] *= scale;
    }
  }
}

export async function createTileThumbnailRenderer(isCurrent: () => boolean) {
  // При смене партии предыдущий кэш может ещё ждать размонтирования своего root.
  while (rendererLifetime) await rendererLifetime;
  if (!isCurrent()) return;
  let release!: () => void;
  let released = false;
  rendererLifetime = new Promise<void>(resolve => {
    release = () => {
      if (released) return;
      released = true;
      rendererLifetime = undefined;
      resolve();
    };
  });
  try {
    return await initializeThumbnailRenderer(release);
  } catch (error) {
    release();
    throw error;
  }
}

async function initializeThumbnailRenderer(release: () => void) {
  const resolution = TILE_THUMBNAIL_SIZE;
  const encodingCanvas = document.createElement('canvas');
  encodingCanvas.width = encodingCanvas.height = resolution;
  const context = encodingCanvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Не удалось создать холст для кодирования миниатюр');
  const image = context.createImageData(resolution, resolution);
  const pixels = new Uint8Array(image.data.length);
  const canvas = document.createElement('canvas');
  let statusMessage = '';
  const creationError = (event: Event) => { statusMessage = contextStatus(event); };
  canvas.addEventListener('webglcontextcreationerror', creationError);
  let gl: THREE.WebGLRenderer;
  let webgl: WebGL2RenderingContext | null = null;
  try {
    // Храним контекст отдельно, чтобы освободить его даже при сбое конструктора Three.
    webgl = canvas.getContext('webgl2', { alpha: true, antialias: true, powerPreference: 'low-power' });
    if (!webgl) throw new ThumbnailContextError('Не удалось создать WebGL-контекст миниатюр');
    gl = new THREE.WebGLRenderer({ canvas, context: webgl });
  } catch (error) {
    webgl?.getExtension('WEBGL_lose_context')?.loseContext();
    logger.warn('thumbnails', 'thumbnail-context-create-failed', 'Не удалось создать WebGL-контекст миниатюр', {
      error, fields: { statusMessage },
    });
    throw error;
  } finally {
    canvas.removeEventListener('webglcontextcreationerror', creationError);
  }
  const readback = new THREE.WebGLRenderTarget(resolution, resolution, { depthBuffer: false });
  const materials = createBoardSurfaceMaterials();
  let hasRoot = false;
  let disposal: Promise<void> | undefined;
  let unavailable = false;
  let restoration: Promise<boolean> | undefined;
  let completeRestoration: ((restored: boolean) => void) | undefined;
  let restoreTimer: ReturnType<typeof setTimeout> | undefined;
  const interrupted = new Error('Захват прерван потерей WebGL-контекста');
  let rejectShot: ((error: unknown) => void) | undefined;
  const stats = () => rendererStats(gl, 'thumbnail');
  const unsubscribe = diagnosticSource('thumbnailRenderer', stats);
  const dispose = (reason = 'session-end') => {
    if (disposal) return disposal;
    unavailable = true;
    clearTimeout(restoreTimer);
    completeRestoration?.(false);
    rejectShot?.(new ThumbnailContextError('Сеанс миниатюр завершён'));
    const fields = { ...stats(), reason };
    disposal = new Promise<void>(resolve => {
      if (hasRoot) unmountComponentAtNode(canvas, () => resolve());
      else resolve();
    }).then(() => {
      canvas.removeEventListener('webglcontextlost', loseContext);
      canvas.removeEventListener('webglcontextrestored', restoreContext);
      materials.dispose();
      readback.dispose();
      gl.dispose();
      if (!gl.getContext().isContextLost()) gl.forceContextLoss();
    }).finally(() => {
      unsubscribe();
      logger.info('thumbnails', 'thumbnail-renderer-disposed', 'Рендерер миниатюр освобождён', {
        fields,
      });
      release();
    });
    return disposal;
  };
  const beginRestoration = (statusMessage = '') => {
    if (unavailable || restoration) return;
    restoration = new Promise(resolve => { completeRestoration = resolve; });
    restoreTimer = setTimeout(() => { void dispose('restore-timeout'); }, RESTORE_TIMEOUT_MS);
    rejectShot?.(interrupted);
    logger.warn('thumbnails', 'thumbnail-context-lost', 'Потерян WebGL-контекст миниатюр', {
      fields: { ...stats(), statusMessage },
    });
  };
  const loseContext = (event: Event) => {
    if (unavailable) return;
    event.preventDefault();
    beginRestoration(contextStatus(event));
  };
  const restoreContext = () => {
    if (!restoration || unavailable) return;
    clearTimeout(restoreTimer);
    gl.initRenderTarget(readback);
    restoration = undefined;
    completeRestoration?.(true);
    completeRestoration = undefined;
    logger.info('thumbnails', 'thumbnail-context-restored', 'WebGL-контекст миниатюр восстановлен');
  };
  canvas.addEventListener('webglcontextlost', loseContext);
  canvas.addEventListener('webglcontextrestored', restoreContext);
  let root: ReturnType<typeof createRoot<HTMLCanvasElement>>;
  try {
    gl.toneMappingExposure = RENDER_PARAMS.renderer.toneMappingExposure;
    gl.initRenderTarget(readback);
    const camera = createThumbnailCamera();
    // У отдельно созданного R3F root нет обвязки Canvas, регистрирующей классы Three.
    extend({
      DirectionalLight: THREE.DirectionalLight, Group: THREE.Group, HemisphereLight: THREE.HemisphereLight,
      InstancedMesh: THREE.InstancedMesh, Mesh: THREE.Mesh,
    });
    root = createRoot(canvas);
    hasRoot = true;
    await root.configure({
      gl, camera, size: { width: resolution, height: resolution, top: 0, left: 0 },
      dpr: 1, shadows: false, frameloop: 'never',
    });
    if (gl.getContext().isContextLost()) beginRestoration();
    if (restoration) await restoration;
    if (unavailable || gl.getContext().isContextLost()) throw new ThumbnailContextError('Контекст миниатюр потерян при создании');
    logger.info('thumbnails', 'thumbnail-renderer-created', 'Создан рендерер миниатюр', { fields: stats() });
  } catch (error) {
    await dispose('initialization-failed');
    throw error;
  }

  const capture = async (input: ThumbnailInput): Promise<Blob> => {
    if (gl.getContext().isContextLost()) beginRestoration();
    if (restoration) await restoration;
    if (unavailable) throw new ThumbnailContextError('WebGL-контекст миниатюр недоступен');

    let done = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      return await new Promise<Blob>((resolve, reject) => {
        rejectShot = reject;
        let submitted = false;
        timeout = setTimeout(() => {
          unavailable = true;
          reject(new ThumbnailContextError('Истекло время захвата миниатюры'));
        }, CAPTURE_TIMEOUT_MS);
        const committed = (advance: RootState['advance']) => {
          if (done || unavailable || submitted) return;
          submitted = true;
          try {
            // Один кадр применяет обычную ориентацию щитов и привязывает их
            // к камере миниатюры. Глобальные эффекты R3F доски не запускаются.
            advance(0, false);
            if (gl.getContext().isContextLost()) throw new ThumbnailContextError('Потерян WebGL-контекст миниатюр');
            // Копируем уже сглаженный sRGB-кадр с текущим tone mapping.
            // GPU-копия ставится в очередь сразу, чтение не блокирует ввод.
            gl.copyFramebufferToTexture(readback.texture);
            void gl.readRenderTargetPixelsAsync(readback, 0, 0, resolution, resolution, pixels).then(result => {
              if (done || unavailable) return;
              const center = 4 * (resolution * (resolution / 2) + resolution / 2) + 3;
              if (!result || pixels[center] === 0) throw new Error('Получен пустой кадр миниатюры');
              writeImage(pixels, image);
              context.putImageData(image, 0, 0);
              encodingCanvas.toBlob(blob => {
                if (done || unavailable) return;
                if (blob?.size) resolve(blob);
                else reject(new Error('Браузер не закодировал миниатюру'));
              }, 'image/webp', 0.9);
            }).catch(reject);
          } catch (error) {
            reject(error);
          }
        };
        void loadTileModels().then(() => {
          if (done || unavailable) return;
          const bundle = input.source === 'instance' ? getBundle(input.id, input.geometrySeed) : getTemplateBundle(input.id);
          if (!bundle) throw new Error('Геометрия миниатюры недоступна');
          root.render(<ThumbnailScene materials={materials} shot={{ bundle, input, committed, reject }} />);
        }).catch(reject);
      });
    } finally {
      done = true;
      clearTimeout(timeout);
      rejectShot = undefined;
      if (!unavailable) root.render(<ThumbnailScene materials={materials} />);
    }
  };

  return {
    async capture(input: ThumbnailInput): Promise<Blob> {
      for (;;) {
        try {
          return await capture(input);
        } catch (error) {
          if (error !== interrupted) {
            if (unavailable || !gl.getContext().isContextLost()) throw error;
            beginRestoration();
          }
          // Потерянный кадр повторяем после восстановления того же контекста.
          if (restoration && !await restoration) {
            throw new ThumbnailContextError('WebGL-контекст миниатюр не восстановился');
          }
        }
      }
    },
    dispose,
  };
}
