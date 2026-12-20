/** Сцена доски, общие маркеры городов и этапы установки тайла и мипла из Presentation. */
// packages/client/src/renderer3d/board/GameBoard3D.tsx
// 🎲 ИГРОВАЯ 3D-ДОСКА (замена SVG Board)
// Собирает слои и управляет этапами анимации сетевой установки: свет с тенями,
// профили камеры, пикинг клетки лучом до плоскости земли. Контракт тот же, что
// у renderer/Board: onGridClick(x, y) и validCells. Владеет временем жизни кэша геометрии партии.
//
// Слои (аналоги SVG-слоёв, снизу вверх):
//   пол и сетка → тайлы с покрытием дорог → кладка и городские стены → щиты → клетки → подсветка регионов и завершений →
//   последние тайлы → debug → превью → падение тайла → мипл-споты → мипли
//
// Клики: ЛКМ — клетка (перетаскивание камеры отличается по event.delta),
//        Ctrl/Cmd+клик — debug-выбор тайла, как в SVG.
import { ANIMATION_TIMING } from '@fiefdom/shared/game/animationTiming';
import { memo, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useFrame, type CanvasProps, type ThreeEvent } from '@react-three/fiber';
import { useCursor } from '@react-three/drei';
import { TILE_SIZE, WORLD_BOUNDS } from '@fiefdom/shared/game/constants';
import { useGameStore } from '@/state/useGameStore';
import { CameraRig, type CameraCommands } from '../camera/CameraRig';
import { DEFAULT_OFFSET } from '../camera/cameraMotion';
import { CameraButtons } from '@/ui/game/CameraButtons';
import { CAMERA_PARAMS, type CameraView } from '../camera/cameraParams';
import { FrameOutline } from '../primitives';
import { BOARD_DRAG_THRESHOLD_PX, worldToCell } from './boardMath';
import { clearGameTileBundles } from '@/assets/tileGeometry';
import { clearBoardCities } from '../cities/boardCities';
import { CellsLayer3D } from './CellsLayer3D';
import { CityWallsLayer3D } from '../cities/walls/CityWallsLayer3D';
import { CityTownLayer3D } from '../cities/town/CityTownLayer3D';
import { DebugLayer3D, LastPlacedLayer3D } from '../overlays/MarkerLayers3D';
import { MeepleLayer3D } from '../props/meeple/MeepleLayer3D';
import { MeepleSelectionLayer3D } from '../props/meeple/MeepleSelectionLayer3D';
import { loadMeepleGeometry } from '../props/meeple/meepleGeometry';
import { PlacedTileAnimation3D } from '../animations/PlacedTileAnimation3D';
import { PreviewTileLayer3D } from '../tiles/PreviewTileLayer3D';
import { RegionOverlayLayer3D } from '../overlays/RegionOverlayLayer3D';
import { CompletionOverlay3D } from '../overlays/CompletionOverlay3D';
import { BoardRenderProfile } from './boardRenderProfile';
import { ShieldsLayer3D } from '../props/shield/ShieldsLayer3D';
import { TilesLayer3D } from '../tiles/TilesLayer3D';
import { BoardCanvas } from './BoardCanvas';
import { CompletedRoadsLayer3D, useGameRoadPlayback } from '../roads/CompletedRoadsLayer3D';
import { clearBoardRoads } from '../roads/boardRoads';
import { PAINTERLY_PALETTE } from '../../theme/renderPalette';

/** Длительность анимации установки (как таймер в SVG Board) */
const PLACEMENT_ANIMATION_MS = ANIMATION_TIMING.tileBeatMs;
const MEEPLE_DROP_DELAY_MS = 300;
const INITIAL_CAMERA: CanvasProps['camera'] = {
  position: [DEFAULT_OFFSET.x, DEFAULT_OFFSET.y, DEFAULT_OFFSET.z],
  fov: CAMERA_PARAMS.views.perspective.fov,
  ...CAMERA_PARAMS.projection,
};

const WORLD_TILES_X = WORLD_BOUNDS.maxX - WORLD_BOUNDS.minX + 1;
const WORLD_TILES_Z = WORLD_BOUNDS.maxY - WORLD_BOUNDS.minY + 1;
const WORLD_WIDTH = WORLD_TILES_X * TILE_SIZE;
const WORLD_DEPTH = WORLD_TILES_Z * TILE_SIZE;
const WORLD_CENTER_X = ((WORLD_BOUNDS.minX + WORLD_BOUNDS.maxX) / 2) * TILE_SIZE;
const WORLD_CENTER_Z = ((WORLD_BOUNDS.minY + WORLD_BOUNDS.maxY) / 2) * TILE_SIZE;

type BoardProps = {
  onGridClick: (x: number, y: number) => void;
  validCells: Set<string>;
};

// 🌍 ПОЛ, СЕТКА, ГРАНИЦА МИРА (аналог BoardBackground)
const BoardFloor = memo(() => {
  return (
    <group position={[WORLD_CENTER_X, 0, WORLD_CENTER_Z]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.05, 0]} receiveShadow>
        <planeGeometry args={[WORLD_WIDTH + TILE_SIZE * 4, WORLD_DEPTH + TILE_SIZE * 4]} />
        <meshStandardMaterial color={PAINTERLY_PALETTE.boardFloor} roughness={1} metalness={0} />
      </mesh>

      {/* Линии сетки идут по границам тайлов (центры тайлов — в кратных TILE_SIZE) */}
      <gridHelper
        args={[WORLD_WIDTH, WORLD_TILES_X, PAINTERLY_PALETTE.grid, PAINTERLY_PALETTE.grid]}
        position={[0, 0.2, 0]}
        material-toneMapped={false}
      />

      {/* Осевые линии */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.04, -WORLD_CENTER_Z]}>
        <planeGeometry args={[WORLD_WIDTH, 2]} />
        <meshBasicMaterial color={PAINTERLY_PALETTE.axis} toneMapped={false} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, Math.PI / 2]} position={[-WORLD_CENTER_X, 0.04, 0]}>
        <planeGeometry args={[WORLD_DEPTH, 2]} />
        <meshBasicMaterial color={PAINTERLY_PALETTE.axis} toneMapped={false} />
      </mesh>

      {/* Граница мира */}
      <FrameOutline size={WORLD_WIDTH} thickness={8} color={PAINTERLY_PALETTE.boardEdge} opacity={0.3} y={0.05} />
    </group>
  );
});
BoardFloor.displayName = 'BoardFloor';

// 🎬 СЦЕНА
function DebugFrameSampler({ sample }: { sample: (delta: number) => void }) {
  useFrame((_, delta) => sample(delta));
  return null;
}

const Scene = ({ onGridClick, validCells, debugFeature }: BoardProps & { debugFeature?: string }) => {
  const roadPlayback = useGameRoadPlayback();
  const { completionHighlight } = useContext(BoardRenderProfile);
  const setDebugSelectedTile = useGameStore((s) => s.setDebugSelectedTile);
  const [hoverCell, setHoverCell] = useState<{ x: number; y: number } | null>(null);

  const hoverValid = hoverCell !== null && validCells.has(`${hoverCell.x},${hoverCell.y}`);
  useCursor(hoverValid);

  /** Единый обработчик кликов по клетке (земля и тайлы) */
  const handleCell = useCallback(
    (x: number, y: number, event: ThreeEvent<MouseEvent>): void => {
      if (event.delta > BOARD_DRAG_THRESHOLD_PX) return; // это было перетаскивание камеры
      if (import.meta.env.DEV && (event.nativeEvent.ctrlKey || event.nativeEvent.metaKey)) {
        setDebugSelectedTile({ x, y });
        return;
      }
      onGridClick(x, y);
    },
    [onGridClick, setDebugSelectedTile]
  );

  const handleGroundClick = useCallback(
    (event: ThreeEvent<MouseEvent>): void => {
      if (event.intersections.some(intersection => intersection.object.userData.meepleOverlayHit)) return;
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
    <>
      <BoardFloor />

      <TilesLayer3D onTileClick={handleCell} roadStates={roadPlayback.surfaces} />
      <CompletedRoadsLayer3D roads={roadPlayback.roads} />
      <CityWallsLayer3D />
      <CityTownLayer3D />
      <ShieldsLayer3D />
      <CellsLayer3D validCells={validCells} hoverCell={hoverCell} />
      <RegionOverlayLayer3D debugFeature={import.meta.env.DEV ? debugFeature : undefined} />
      {completionHighlight && <CompletionOverlay3D roads={roadPlayback.completions} />}
      <LastPlacedLayer3D />
      {import.meta.env.DEV && <DebugLayer3D />}
      <PreviewTileLayer3D />
      <PlacedTileAnimation3D />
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

    </>
  );
};

// 🎲 ДОСКА
export const GameBoard3D = ({
  onGridClick, validCells, onCreated, frameloop, debugFeature, onDebugFrame,
}: BoardProps & Pick<CanvasProps, 'onCreated' | 'frameloop'> & { debugFeature?: string; onDebugFrame?: (delta: number) => void }) => {
  const [view, setView] = useState<CameraView>('perspective');
  const gameStartTime = useGameStore(s => s.gameStartTime);
  const commands = useRef<CameraCommands | null>(null);
  const available = useRef(validCells);
  useLayoutEffect(() => { available.current = validCells; }, [validCells]);
  const placementAnimation = useGameStore((s) => s.placementAnimation);
  const setPlacementAnimation = useGameStore((s) => s.setPlacementAnimation);

  // При входе и восстановлении партии доска может работать, пока модель загружается.
  useEffect(() => { void loadMeepleGeometry(); }, [gameStartTime]);

  // MapControls ищет корень canvas при снятии обработчика клавиатуры.
  // Очистка внешнего React-дерева проходит до отсоединения холста, а
  // вложенное дерево R3F может размонтироваться уже после удаления из DOM.
  useLayoutEffect(() => () => commands.current?.dispose(), []);

  useEffect(() => () => {
    clearBoardCities();
    clearBoardRoads();
    clearGameTileBundles();
  }, []);

  // Переход этапа одновременно запускает падение мипла и звуковой эффект.
  useEffect(() => {
    if (!placementAnimation) return;
    const startMeeple = placementAnimation.meeple && !placementAnimation.meepleStarted;
    const deadline = placementAnimation.startTime + (startMeeple ? MEEPLE_DROP_DELAY_MS : PLACEMENT_ANIMATION_MS);
    const timer = setTimeout(() => {
      const state = useGameStore.getState();
      if (state.placementAnimation !== placementAnimation) return;
      if (!startMeeple || Date.now() >= placementAnimation.startTime + PLACEMENT_ANIMATION_MS ||
          document.hidden || !state.isConnected || state.isReconnecting ||
          state.isReconnectingToRoom || state.phase === 'lobby' || state.phase === 'gameOver') {
        setPlacementAnimation(null);
      } else {
        setPlacementAnimation({ ...placementAnimation, meepleStarted: true });
      }
    }, Math.max(0, deadline - Date.now()));
    const skipHidden = () => {
      if (document.hidden && useGameStore.getState().placementAnimation === placementAnimation) {
        setPlacementAnimation(null);
      }
    };
    document.addEventListener('visibilitychange', skipHidden);
    skipHidden();
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', skipHidden);
    };
  }, [placementAnimation, setPlacementAnimation]);

  return (
    <div className="board-3d" style={{ background: PAINTERLY_PALETTE.background }}>
      <CameraButtons tactical={view === 'topDown'} onToggle={() => commands.current?.toggleView()}
        onOverview={() => commands.current?.overview()} />
      <BoardCanvas
        key={gameStartTime ?? 'game'}
        onCreated={onCreated}
        frameloop={frameloop}
        camera={INITIAL_CAMERA}
      >
        <Scene onGridClick={onGridClick} validCells={validCells} debugFeature={debugFeature} />
        <CameraRig commands={commands} onViewChange={setView} available={available} />
        {import.meta.env.DEV && onDebugFrame && <DebugFrameSampler sample={onDebugFrame} />}
      </BoardCanvas>
    </div>
  );
};
