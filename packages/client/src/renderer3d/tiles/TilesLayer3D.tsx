// packages/client/src/renderer3d/tiles/TilesLayer3D.tsx
// ============================================
// 🗺️ СЛОЙ ТАЙЛОВ (аналог SVG TilesLayer + TileItem)
// ============================================
// • один InstancedMesh на каждый общий бандл геометрии, с учётом зерна экземпляра;
// • независимые состояния покрытия передаются вместе с клетками группы;
// • тайл, который сейчас падает (placementAnimation), в инстансы не входит —
//   его рисует PlacedTileAnimation3D;
// • поля с рельефом рисует FieldRegionsLayer3D (общие меши регионов), а не меши тайлов;
// • природные пропсы собираются по всей карте независимо от бандлов поверхностей;
// • под каждым тайлом — подложка (слой baseHeight), но только если у мешей тайлов нет
//   стен по периметру (boundaryWalls: false): стены на стыках скрыты соседями, снизу
//   тайл — тонкий лист, а подложка делает край кластера цельным. С boundaryWalls: true
//   (сейчас в geometryParams.json) стены уже есть, подложка не нужна.
// ============================================
import { memo, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import { useGameStore } from '@/state/useGameStore';
import type { TileBundle } from '@/geometry/tile/tileMesh';
import { bundleToken } from '@/geometry/cache/bundleToken';
import { TileInstances, type TilePlacement } from '@/renderer3d/tiles/TileMeshObjects';
import { BOARD_MESH_PARAMS } from '@/renderer3d/board/boardRenderSettings';
import { getBundle } from '@/assets/tileGeometry';
import { useSurfaceMaterial } from '../materials/surfaceMaterials';
import { FieldRegionsLayer3D } from '../terrain/FieldRegionsLayer3D';
import type { RoadSurfaceStates } from '../roads/roadPlayback';
import { NatureProps } from './NatureProps';
import { useFieldTerrain } from '../terrain/useFieldTerrain';

interface TilesLayer3DProps {
  roadStates: RoadSurfaceStates;
  /** Клик по поставленному тайлу (координаты клетки) */
  onTileClick: (x: number, y: number, event: ThreeEvent<MouseEvent>) => void;
}

// ============================================
// 🧱 ПОДЛОЖКА
// ============================================
const SLAB_INSET = 0.1;

const Slabs = memo(({ placements }: { placements: readonly TilePlacement[] }) => {
  const ref = useRef<THREE.InstancedMesh>(null);
  const height = BOARD_MESH_PARAMS.baseHeight;

  const geometry = useMemo(
    () => new THREE.BoxGeometry(TILE_SIZE - SLAB_INSET * 2, height, TILE_SIZE - SLAB_INSET * 2),
    [height]
  );
  const material = useSurfaceMaterial('slab');
  useEffect(() => () => geometry.dispose(), [geometry]);

  useLayoutEffect(() => {
    const instanced = ref.current;
    if (!instanced) return;
    const dummy = new THREE.Object3D();
    placements.forEach((placement, index) => {
      dummy.position.set(placement.col * TILE_SIZE, height / 2, placement.row * TILE_SIZE);
      dummy.updateMatrix();
      instanced.setMatrixAt(index, dummy.matrix);
    });
    instanced.instanceMatrix.needsUpdate = true;
    instanced.computeBoundingSphere();
  }, [placements, height, geometry]);

  if (height <= 0 || placements.length === 0) return null;
  return (
    <instancedMesh
      ref={ref}
      args={[geometry, undefined, placements.length]}
      material={material}
      castShadow
      receiveShadow
      frustumCulled={false}
    />
  );
});
Slabs.displayName = 'Slabs';

// ============================================
// 🗺️ СЛОЙ
// ============================================
export const TilesLayer3D = memo(({ onTileClick, roadStates }: TilesLayer3DProps) => {
  const board = useGameStore((s) => s.board);
  const terrain = useFieldTerrain();
  const skipKey = useGameStore((s) => {
    const tile = s.placementAnimation?.tile;
    return tile ? `${tile.x},${tile.y}` : null;
  });

  const { placements, groups, natureTiles } = useMemo(() => {
    const all: TilePlacement[] = [];
    const natureTiles: (TilePlacement & { bundle: TileBundle; seed?: string })[] = [];
    const byBundle = new Map<TileBundle, TilePlacement[]>();

    for (const tile of board.values()) {
      if (`${tile.x},${tile.y}` === skipKey) continue;

      const bundle = getBundle(tile.templateId, tile.geometrySeed);
      if (!bundle) continue;

      const placement: TilePlacement = {
        key: `${tile.x},${tile.y}`,
        col: tile.x,
        row: tile.y,
        rotation: tile.rotation,
      };
      all.push(placement);
      natureTiles.push({ ...placement, bundle, seed: tile.geometrySeed });
      const list = byBundle.get(bundle);
      if (list) list.push(placement);
      else byBundle.set(bundle, [placement]);
    }

    return {
      placements: all,
      natureTiles,
      groups: [...byBundle].map(([bundle, placements]) => ({
        key: bundleToken(bundle), mesh: bundle.mesh, roads: bundle.roadCurbs, placements,
      })),
    };
  }, [board, skipKey]);

  return (
    <>
      {!BOARD_MESH_PARAMS.boundaryWalls && <Slabs placements={placements} />}
      <FieldRegionsLayer3D />
      <NatureProps tiles={natureTiles} terrain={terrain} />
      {groups.map(({ key, mesh, roads, placements: tiles }) => (
        <TileInstances
          key={key}
          mesh={mesh}
          placements={tiles}
          roadSegments={roads}
          roadStates={roadStates}
          onClick={(hit, event) => {
            if (event.intersections.some(intersection => intersection.object.userData.meepleOverlayHit)) return;
            // Клик по тайлу не должен дойти до невидимой плоскости земли под ним
            event.stopPropagation();
            onTileClick(hit.placement.col, hit.placement.row, event);
          }}
        />
      ))}
    </>
  );
});
TilesLayer3D.displayName = 'TilesLayer3D';