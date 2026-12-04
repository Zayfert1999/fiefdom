// packages/client/src/renderer3d/overlays/MarkerLayers3D.tsx
// Слой отметок доски использует геометрию отмеченного экземпляра.
// ============================================
// 🎯 МАРКЕРЫ ТАЙЛОВ
// ============================================
// • LastPlacedLayer3D — углы цвета игрока вокруг его последнего тайла;
// • DebugLayer3D — фиолетовая рамка тайла, выбранного Ctrl+кликом
//   (аналог SVG DebugOverlay).
//
// Углы последнего хода лежат на поверхности. Отладочная рамка выше рельефа.
// ============================================
import { memo, useEffect, useMemo } from 'react';
import type { Mesh } from 'three';
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import type { PlacedTile } from '@fiefdom/shared/game/types';
import type { TileMeshData } from '@/geometry/tile/tileMesh';
import { useGameStore } from '@/state/useGameStore';
import { FrameOutline } from '../primitives';
import { BOARD_TOP_Y } from '@/renderer3d/board/boardRenderSettings';
import { getBundle } from '@/assets/tileGeometry';
import { useFieldTerrain } from '../terrain/useFieldTerrain';
import type { BoardFieldTerrain } from '../terrain/fieldTerrain';
import { createLastTileMarkerGeometry, createLastTileMarkerMaterial } from './lastTileMarker';

/** Выше самого высокого холма полей, чтобы рамку не закрывал рельеф */
const FRAME_Y = BOARD_TOP_Y + 0.6;
const DEBUG_COLOR = '#e100ff';
const noRaycast: Mesh['raycast'] = () => undefined;

const LastTileMarker = memo(({ tile, mesh, terrain, color }: {
  tile: PlacedTile;
  mesh: TileMeshData;
  terrain: BoardFieldTerrain;
  color: string;
}) => {
  const geometry = useMemo(() => createLastTileMarkerGeometry(tile, mesh, terrain), [tile, mesh, terrain]);
  const material = useMemo(() => createLastTileMarkerMaterial(color), [color]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => material.dispose(), [material]);
  return (
    <mesh
      name="last-tile-marker"
      position={[tile.x * TILE_SIZE, 0, tile.y * TILE_SIZE]}
      geometry={geometry}
      material={material}
      renderOrder={4}
      raycast={noRaycast}
    />
  );
});
LastTileMarker.displayName = 'LastTileMarker';

export const LastPlacedLayer3D = memo(() => {
  const lastPlacedTiles = useGameStore((s) => s.lastPlacedTiles);
  const board = useGameStore((s) => s.board);
  const dropping = useGameStore((s) => s.placementAnimation?.tile);
  const terrain = useFieldTerrain();

  return (
    <>
      {Array.from(lastPlacedTiles.entries()).map(([playerId, mark]) => {
        if (dropping?.x === mark.x && dropping.y === mark.y) return null;
        const tile = board.get(`${mark.x},${mark.y}`);
        const bundle = tile && getBundle(tile.templateId, tile.geometrySeed);
        if (!tile || !bundle) return null;
        return <LastTileMarker key={playerId} tile={tile} mesh={bundle.mesh} terrain={terrain} color={mark.color} />;
      })}
    </>
  );
});
LastPlacedLayer3D.displayName = 'LastPlacedLayer3D';

export const DebugLayer3D = memo(() => {
  const selected = useGameStore((s) => s.debugSelectedTile);
  if (!selected) return null;

  return (
    <group position={[selected.x * TILE_SIZE, 0, selected.y * TILE_SIZE]}>
      <FrameOutline size={TILE_SIZE} thickness={3} color={DEBUG_COLOR} y={FRAME_Y + 0.2} />
    </group>
  );
});
DebugLayer3D.displayName = 'DebugLayer3D';