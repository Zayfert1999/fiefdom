// packages/client/src/renderer3d/GameBoard3D.tsx
// ============================================
// 🎲 ИГРОВАЯ 3D-ДОСКА (замена SVG Board)
// ============================================
// Собирает слои на базе скелета sandbox/board/Board3D.tsx: свет с тенями,
// MapControls, пикинг клетки лучом до плоскости земли. Контракт тот же, что
// у renderer/Board: onGridClick(x, y) и validCells.
//
// Слои (аналоги SVG-слоёв, снизу вверх):
//   пол и сетка → тайлы → городские стены → щиты → клетки → подсветка регионов → завершение →
//   последние тайлы → debug → превью → падение тайла → мипл-споты → мипли
//
// Клики: ЛКМ — клетка (перетаскивание камеры отличается по event.delta),
//        Ctrl/Cmd+клик — debug-выбор тайла, как в SVG.
// ============================================
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react';
import * as THREE from 'three';
import { Canvas, type ThreeEvent, useThree } from '@react-three/fiber';
import { MapControls, useCursor } from '@react-three/drei';
import { TILE_SIZE, WORLD_BOUNDS } from '@fiefdom/shared/core/constants';
import { useGameStore } from '@/state/useGameStore';
import { CAMERA_MAX_DISTANCE, CAMERA_MIN_DISTANCE, CameraRig, DEFAULT_CAMERA_OFFSET } from './CameraRig';
import { CAMERA_PRESET, controlsLimits } from './cameraPreset';
import { FrameOutline } from './primitives';
import { useShieldResources } from './models/ShieldModel';
import { worldToCell } from './boardMath';
import { prewarmBundles } from './tileBundles';
import { CellsLayer3D } from './layers/CellsLayer3D';
import { CityWallsLayer3D } from './layers/CityWallsLayer3D';
import { CityTownLayer3D } from './layers/CityTownLayer3D';
import { DebugLayer3D, LastPlacedLayer3D } from './layers/MarkerLayers3D';
import { MeepleLayer3D } from './layers/MeepleLayer3D';
import { MeepleSelectionLayer3D } from './layers/MeepleSelectionLayer3D';
import { PlacedTileAnimation3D } from './layers/PlacedTileAnimation3D';
import { PreviewTileLayer3D } from './layers/PreviewTileLayer3D';
import { CompletionOverlay3D, RegionOverlayLayer3D } from './layers/RegionOverlayLayer3D';
import { ShieldsLayer3D } from './layers/ShieldsLayer3D';
import { TilesLayer3D } from './layers/TilesLayer3D';
import { BoardLights } from './BoardLights';
import { PainterlyLights } from './PainterlyLights';
import { PAINTERLY_LIGHT, PAINTERLY_QUALITY, RenderProfileContext, type RenderProfile, useRenderProfile } from './renderProfile';
import { BoardSurfaceMaterialsContext, createBoardSurfaceMaterials } from './surfaceMaterials';
import { PAINTERLY_PALETTE } from './painterlySurfaces';

/** Длительность анимации установки (как таймер в SVG Board) */
const PLACEMENT_ANIMATION_MS = 700;
/** Сдвиг курсора между нажатием и отпусканием, после которого это перетаскивание камеры */
const CLICK_DRAG_PX = 5;

const WORLD_TILES_X = WORLD_BOUNDS.maxX - WORLD_BOUNDS.minX + 1;
const WORLD_TILES_Z = WORLD_BOUNDS.maxY - WORLD_BOUNDS.minY + 1;
const WORLD_WIDTH = WORLD_TILES_X * TILE_SIZE;
const WORLD_DEPTH = WORLD_TILES_Z * TILE_SIZE;
const WORLD_CENTER_X = ((WORLD_BOUNDS.minX + WORLD_BOUNDS.maxX) / 2) * TILE_SIZE;
const WORLD_CENTER_Z = ((WORLD_BOUNDS.minY + WORLD_BOUNDS.maxY) / 2) * TILE_SIZE;

/** Ограничения MapControls из пресета камеры (жёсткие углы или свободное вращение) */
const LIMITS = controlsLimits(CAMERA_PRESET);

/** Без вращения ПКМ и второй палец тоже панорамируют/зумят — вращать всё равно нечего */
const LOCKED_BUTTONS = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
const LOCKED_TOUCHES = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_PAN };

type BoardProps = {
  onGridClick: (x: number, y: number) => void;
  validCells: Set<string>;
};

const COMPACT_DISPLAY = '(max-width: 760px), (pointer: coarse) and (max-width: 1200px)';
const isCompactDisplay = () => window.matchMedia(COMPACT_DISPLAY).matches;
function subscribeToDisplay(callback: () => void) {
  const query = window.matchMedia(COMPACT_DISPLAY);
  query.addEventListener('change', callback);
  return () => query.removeEventListener('change', callback);
}

// ============================================
// 🌍 ПОЛ, СЕТКА, ГРАНИЦА МИРА (аналог BoardBackground)
// ============================================
const BoardFloor = memo(() => {
  const painterly = useRenderProfile() === 'painterly';
  const grid = painterly ? '#434b41' : '#363636';
  const axis = painterly ? '#474e45' : '#444444';
  return (
    <group position={[WORLD_CENTER_X, 0, WORLD_CENTER_Z]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.05, 0]} receiveShadow>
        <planeGeometry args={[WORLD_WIDTH + TILE_SIZE * 4, WORLD_DEPTH + TILE_SIZE * 4]} />
        <meshStandardMaterial color={painterly ? '#3b473e' : '#202020'} roughness={1} metalness={0} />
      </mesh>

      {/* Линии сетки идут по границам тайлов (центры тайлов — в кратных TILE_SIZE) */}
      <gridHelper
        args={[WORLD_WIDTH, WORLD_TILES_X, grid, grid]}
        position={[0, painterly ? 0.2 : 0.03, 0]}
        material-toneMapped={!painterly}
      />

      {/* Осевые линии */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.04, -WORLD_CENTER_Z]}>
        <planeGeometry args={[WORLD_WIDTH, 2]} />
        <meshBasicMaterial color={axis} toneMapped={!painterly} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, Math.PI / 2]} position={[-WORLD_CENTER_X, 0.04, 0]}>
        <planeGeometry args={[WORLD_DEPTH, 2]} />
        <meshBasicMaterial color={axis} toneMapped={!painterly} />
      </mesh>

      {/* Граница мира */}
      <FrameOutline size={WORLD_WIDTH} thickness={8} color={painterly ? '#a66a55' : '#ff0000'} opacity={0.3} y={0.05} />
    </group>
  );
});
BoardFloor.displayName = 'BoardFloor';

// ============================================
// 🎬 СЦЕНА
// ============================================
const Scene = ({ onGridClick, validCells, shadowSize }: BoardProps & { shadowSize: number }) => {
  const painterly = useRenderProfile() === 'painterly';
  const gl = useThree((s) => s.gl);
  const surfaceMaterials = useMemo(() => createBoardSurfaceMaterials(), []);
  useEffect(() => () => surfaceMaterials.dispose(), [surfaceMaterials]);
  useLayoutEffect(() => {
    gl.outputColorSpace = THREE.SRGBColorSpace;
    gl.toneMapping = THREE.ACESFilmicToneMapping;
    gl.toneMappingExposure = painterly ? PAINTERLY_LIGHT.exposure : 1;
  }, [gl, painterly]);

  const setDebugSelectedTile = useGameStore((s) => s.setDebugSelectedTile);
  const shieldResources = useShieldResources();
  const [hoverCell, setHoverCell] = useState<{ x: number; y: number } | null>(null);

  const hoverValid = hoverCell !== null && validCells.has(`${hoverCell.x},${hoverCell.y}`);
  useCursor(hoverValid);

  // Прогрев геометрии тайлов в простое: первый тайл в руке не подвесит кадр
  useEffect(() => prewarmBundles(), []);

  /** Единый обработчик кликов по клетке (земля и тайлы) */
  const handleCell = useCallback(
    (x: number, y: number, event: ThreeEvent<MouseEvent>): void => {
      if (event.delta > CLICK_DRAG_PX) return; // это было перетаскивание камеры
      if (event.nativeEvent.ctrlKey || event.nativeEvent.metaKey) {
        setDebugSelectedTile({ x, y });
        return;
      }
      onGridClick(x, y);
    },
    [onGridClick, setDebugSelectedTile]
  );

  const handleGroundClick = useCallback(
    (event: ThreeEvent<MouseEvent>): void => {
      event.stopPropagation();
      const cell = worldToCell(event.point.x, event.point.z);
      handleCell(cell.x, cell.y, event);
    },
    [handleCell]
  );

  const handleGroundMove = useCallback((event: ThreeEvent<PointerEvent>): void => {
    const cell = worldToCell(event.point.x, event.point.z);
    setHoverCell((prev) => (prev && prev.x === cell.x && prev.y === cell.y ? prev : cell));
  }, []);

  return (
    <BoardSurfaceMaterialsContext.Provider value={surfaceMaterials}>
      <color attach="background" args={[painterly ? PAINTERLY_PALETTE.background : '#1a1a1a']} />
      {!painterly && <BoardLights />}
      <BoardFloor />

      <TilesLayer3D onTileClick={handleCell} />
      <CityWallsLayer3D />
      <CityTownLayer3D />
      <ShieldsLayer3D resources={shieldResources} />
      <CellsLayer3D validCells={validCells} hoverCell={hoverCell} />
      <RegionOverlayLayer3D />
      <CompletionOverlay3D />
      <LastPlacedLayer3D />
      <DebugLayer3D />
      <PreviewTileLayer3D shields={shieldResources} />
      <PlacedTileAnimation3D shields={shieldResources} />
      <MeepleSelectionLayer3D />
      <MeepleLayer3D />

      {/* Невидимая плоскость для пикинга клеток, в том числе пустых */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[WORLD_CENTER_X, 0.01, WORLD_CENTER_Z]}
        onClick={handleGroundClick}
        onPointerMove={handleGroundMove}
        onPointerOut={() => setHoverCell(null)}
      >
        <planeGeometry args={[WORLD_WIDTH + TILE_SIZE * 4, WORLD_DEPTH + TILE_SIZE * 4]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>

      <MapControls
        makeDefault
        enableDamping
        dampingFactor={0.08}
        screenSpacePanning={false}
        minDistance={CAMERA_MIN_DISTANCE}
        maxDistance={CAMERA_MAX_DISTANCE}
        enableRotate={LIMITS.enableRotate}
        minPolarAngle={LIMITS.minPolarAngle}
        maxPolarAngle={LIMITS.maxPolarAngle}
        minAzimuthAngle={LIMITS.minAzimuthAngle}
        maxAzimuthAngle={LIMITS.maxAzimuthAngle}
        {...(LIMITS.enableRotate ? {} : { mouseButtons: LOCKED_BUTTONS, touches: LOCKED_TOUCHES })}
      />
      <CameraRig />
      {painterly && <PainterlyLights shadowSize={shadowSize} />}
    </BoardSurfaceMaterialsContext.Provider>
  );
};

// ============================================
// 🎲 ДОСКА
// ============================================
export const GameBoard3D = ({ onGridClick, validCells }: BoardProps) => {
  const [profile, setProfile] = useState<RenderProfile>(
    () => new URLSearchParams(window.location.search).get('renderProfile') === 'classic' ? 'classic' : 'painterly'
  );
  const compact = useSyncExternalStore(subscribeToDisplay, isCompactDisplay);
  const quality = compact ? PAINTERLY_QUALITY.mobile : PAINTERLY_QUALITY.desktop;
  const phase = useGameStore((s) => s.phase);
  const placementAnimation = useGameStore((s) => s.placementAnimation);
  const setPlacementAnimation = useGameStore((s) => s.setPlacementAnimation);

  // Очистка анимации установки (как в SVG Board)
  useEffect(() => {
    if (!placementAnimation) return;
    const timer = setTimeout(() => setPlacementAnimation(null), PLACEMENT_ANIMATION_MS);
    return () => clearTimeout(timer);
  }, [placementAnimation, setPlacementAnimation]);

  const isBoardLocked = phase === 'endTurn';

  return (
    <div
      className="board-3d"
      style={{
        pointerEvents: isBoardLocked ? 'none' : 'auto',
        background: profile === 'painterly' ? PAINTERLY_PALETTE.background : undefined,
      }}
    >
      <Canvas
        shadows="soft"
        dpr={[1, profile === 'painterly' ? quality.dpr : 2]}
        camera={{
          position: [DEFAULT_CAMERA_OFFSET.x, DEFAULT_CAMERA_OFFSET.y, DEFAULT_CAMERA_OFFSET.z],
          fov: CAMERA_PRESET.fov,
          near: 10,
          far: 8000,
        }}
      >
        <RenderProfileContext.Provider value={profile}>
          <Scene onGridClick={onGridClick} validCells={validCells} shadowSize={quality.shadowSize} />
        </RenderProfileContext.Provider>
      </Canvas>
      {import.meta.env.DEV && (
        <button
          type="button"
          className="board-3d-profile"
          aria-label="Переключить профиль рендера"
          onClick={() => setProfile((current) => current === 'painterly' ? 'classic' : 'painterly')}
        >
          {profile === 'painterly' ? 'Painterly' : 'Classic'}
        </button>
      )}
    </div>
  );
};
