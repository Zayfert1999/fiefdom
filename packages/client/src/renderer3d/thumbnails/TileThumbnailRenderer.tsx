/** Захватывает PNG из одного внеэкранного холста R3F, используя визуальные компоненты доски. */
import { Component, useLayoutEffect, type ReactNode } from 'react';
import { createRoot, extend, useThree, type RootState } from '@react-three/fiber';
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
import { rendererStats } from '../rendererStats';
import { diagnosticSource, logger } from '@/utils/logger';

const CAPTURE_TIMEOUT_MS = 15_000;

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
      // умноженный на покрытие пикселя. PNG нужен прямой альфа-канал.
      if (alpha === 0 || alpha === 255) continue;
      const scale = 255 / alpha;
      image.data[x] *= scale;
      image.data[x + 1] *= scale;
      image.data[x + 2] *= scale;
    }
  }
}

export function createTileThumbnailRenderer() {
  const resolution = TILE_THUMBNAIL_SIZE;
  const png = document.createElement('canvas');
  png.width = png.height = resolution;
  const context = png.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Не удалось создать холст для кодирования миниатюр');
  const image = context.createImageData(resolution, resolution);
  const pixels = new Uint8Array(image.data.length);
  const canvas = document.createElement('canvas');
  const gl = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' });
  gl.toneMappingExposure = RENDER_PARAMS.renderer.toneMappingExposure;
  const readback = new THREE.WebGLRenderTarget(resolution, resolution, { depthBuffer: false });
  gl.initRenderTarget(readback);
  const camera = createThumbnailCamera();
  // Canvas доски регистрирует классы Three сам. У отдельно созданного R3F root
  // этой обвязки нет, поэтому регистрируем классы для общих компонентов.
  extend({
    DirectionalLight: THREE.DirectionalLight, Group: THREE.Group, HemisphereLight: THREE.HemisphereLight,
    InstancedMesh: THREE.InstancedMesh, Mesh: THREE.Mesh,
  });
  const root = createRoot(canvas);
  const ready = root.configure({
    gl, camera, size: { width: resolution, height: resolution, top: 0, left: 0 },
    dpr: 1, shadows: false, frameloop: 'never',
  });
  const materials = createBoardSurfaceMaterials();
  let unavailable = false;
  let disposed = false;
  let rejectShot: ((error: unknown) => void) | undefined;
  const unsubscribe = diagnosticSource('thumbnailRenderer', () => rendererStats(gl));
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    unavailable = true;
    unsubscribe();
    rejectShot?.(new ThumbnailContextError('Сеанс миниатюр завершён'));
    canvas.removeEventListener('webglcontextlost', loseContext);
    void ready.catch(() => undefined).then(() => {
      root.unmount();
      materials.dispose();
      readback.dispose();
      gl.dispose();
      if (!gl.getContext().isContextLost()) gl.forceContextLoss();
    });
  };
  const loseContext = (event: Event) => {
    event.preventDefault();
    unavailable = true;
    logger.warn('thumbnails', 'thumbnail-context-lost', 'Потерян WebGL-контекст миниатюр', {
      fields: rendererStats(gl),
    });
    rejectShot?.(new ThumbnailContextError('Потерян WebGL-контекст миниатюр'));
    dispose();
  };
  canvas.addEventListener('webglcontextlost', loseContext);

  return {
    async capture(input: ThumbnailInput): Promise<Blob> {
      if (unavailable) throw new ThumbnailContextError('WebGL-контекст миниатюр недоступен');

      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        return await new Promise<Blob>((resolve, reject) => {
          rejectShot = reject;
          timeout = setTimeout(() => {
            unavailable = true;
            reject(new ThumbnailContextError('Истекло время захвата миниатюры'));
          }, CAPTURE_TIMEOUT_MS);
          const committed = (advance: RootState['advance']) => {
            if (unavailable) return;
            try {
              // Один кадр применяет обычную ориентацию щитов и привязывает их
              // к камере миниатюры. Глобальные эффекты R3F доски не запускаются.
              advance(0, false);
              if (gl.getContext().isContextLost()) throw new ThumbnailContextError('Потерян WebGL-контекст миниатюр');
              // Копируем уже сглаженный sRGB-кадр с текущим tone mapping.
              // GPU-копия ставится в очередь сразу, чтение не блокирует ввод.
              gl.copyFramebufferToTexture(readback.texture);
              void gl.readRenderTargetPixelsAsync(readback, 0, 0, resolution, resolution, pixels).then(result => {
                if (unavailable) return;
                const center = 4 * (resolution * (resolution / 2) + resolution / 2) + 3;
                if (!result || pixels[center] === 0) throw new Error('Получен пустой кадр миниатюры');
                writeImage(pixels, image);
                context.putImageData(image, 0, 0);
                png.toBlob(blob => {
                  if (unavailable) return;
                  if (blob?.size) resolve(blob);
                  else reject(new Error('Браузер не закодировал PNG миниатюры'));
                }, 'image/png');
              }).catch(reject);
            } catch (error) {
              reject(error);
            }
          };
          void Promise.all([ready, loadTileModels()]).then(() => {
            if (unavailable) return;
            const bundle = input.source === 'instance' ? getBundle(input.id, input.geometrySeed) : getTemplateBundle(input.id);
            if (!bundle) throw new Error('Геометрия миниатюры недоступна');
            root.render(<ThumbnailScene materials={materials} shot={{ bundle, input, committed, reject }} />);
          }).catch(reject);
        });
      } finally {
        clearTimeout(timeout);
        rejectShot = undefined;
        if (!unavailable) root.render(<ThumbnailScene materials={materials} />);
      }
    },
    dispose,
  };
}
