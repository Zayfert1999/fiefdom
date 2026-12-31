// Слой отметок доски использует геометрию отмеченного экземпляра.
// 🎯 МАРКЕРЫ ТАЙЛОВ
// • LastPlacedLayer3D — углы последнего тайла и выделение тайла из уведомления;
// • DebugLayer3D — фиолетовая рамка тайла, выбранного Ctrl+кликом
//   (аналог SVG DebugOverlay).
//
// Углы последнего хода лежат на поверхности. Отладочная рамка выше рельефа.
import { memo, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import type { Mesh } from 'three';
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import type { PlacedTile } from '@fiefdom/shared/game/types';
import type { TileMeshData } from '@/geometry/tile/tileMesh';
import { useGameStore } from '@/state/useGameStore';
import { canInspectTile } from '@/state/slices/uiSlice';
import { FrameOutline } from '../primitives';
import { BOARD_TOP_Y } from '@/renderer3d/board/boardRenderSettings';
import { getBundle } from '@/assets/tileGeometry';
import { useFieldTerrain } from '../terrain/useFieldTerrain';
import type { BoardFieldTerrain } from '../terrain/fieldTerrain';
import { RENDER_PARAMS } from '../config/renderParams';
import {
  createLastTileMarkerGeometry, createLastTileMarkerMaterial, setLastTileMarkerColor, setLastTileMarkerFrame,
} from './lastTileMarker';

/** Выше самого высокого холма полей, чтобы рамку не закрывал рельеф */
const FRAME_Y = BOARD_TOP_Y + 0.6;
const DEBUG_COLOR = '#e100ff';
const marker = RENDER_PARAMS.effects.lastTileMarker;
const noRaycast: Mesh['raycast'] = () => undefined;

const LastTileMarker = memo(({ tile, mesh, terrain, color, startedAt }: {
  tile: PlacedTile;
  mesh: TileMeshData;
  terrain: BoardFieldTerrain;
  color: string;
  startedAt?: number;
}) => {
  const geometry = useMemo(() => createLastTileMarkerGeometry(tile, mesh, terrain), [tile, mesh, terrain]);
  const material = useMemo(() => createLastTileMarkerMaterial(), []);
  const invalidate = useThree(state => state.invalidate);
  const active = useRef<number | null>(null);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => material.dispose(), [material]);
  useLayoutEffect(() => {
    setLastTileMarkerColor(material, color);
    invalidate();
  }, [material, color, invalidate]);
  useLayoutEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
      document.documentElement.hasAttribute('data-reduce-ui');
    const elapsed = startedAt === undefined || reduced ? Infinity : Date.now() - startedAt;
    active.current = marker.animation.enabled && elapsed < marker.animation.durationMs ? startedAt ?? null : null;
    setLastTileMarkerFrame(material, elapsed);
    invalidate();
  }, [startedAt, material, invalidate]);
  useFrame(() => {
    if (active.current === null) return;
    const elapsed = Date.now() - active.current;
    setLastTileMarkerFrame(material, elapsed);
    if (elapsed < marker.animation.durationMs) invalidate();
    else active.current = null;
  });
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
  const starts = useGameStore(s => s.tileMarkerStarts);
  const dropping = useGameStore((s) => s.placementAnimation?.tile);
  const inspectionKey = useGameStore(s => s.tileInspection && canInspectTile(s, s.tileInspection)
    ? s.tileInspection.tileKey : null);
  const terrain = useFieldTerrain();
  const marks = new Map(Array.from(lastPlacedTiles.values(), mark => [`${mark.x},${mark.y}`, mark.color]));
  if (inspectionKey) marks.set(inspectionKey, marker.inspectionColor);

  return (
    <>
      {Array.from(marks, ([key, color]) => {
        const tile = board.get(key);
        if (!tile || (dropping?.x === tile.x && dropping.y === tile.y)) return null;
        const bundle = tile && getBundle(tile.templateId, tile.geometrySeed);
        if (!bundle) return null;
        return <LastTileMarker key={key} tile={tile} mesh={bundle.mesh} terrain={terrain}
          color={color} startedAt={starts.get(key)} />;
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