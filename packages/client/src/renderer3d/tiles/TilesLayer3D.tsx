/** Уникальные поверхности поставленных тайлов, подложки и общие пропсы доски. */
// • тайл, который сейчас падает (placementAnimation), в слой не входит —
//   его рисует PlacedTileAnimation3D;
// • поля с рельефом рисует FieldRegionsLayer3D (общие меши регионов), а не меши тайлов;
// • природные пропсы собираются по всей карте независимо от бандлов поверхностей;
// • под каждым тайлом — подложка (слой baseHeight), но только если у мешей тайлов нет
//   стен по периметру (boundaryWalls: false): стены на стыках скрыты соседями, снизу
//   тайл — тонкий лист, а подложка делает край кластера цельным. С boundaryWalls: true
//   (сейчас в geometryParams.json) стены уже есть, подложка не нужна.
import { memo, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import { useGameStore } from '@/state/useGameStore';
import type { TileBundle } from '@/geometry/tile/tileMesh';
import { TileMeshObject, type TilePlacement } from '@/renderer3d/tiles/TileMeshObjects';
import { BOARD_MESH_PARAMS } from '@/renderer3d/board/boardRenderSettings';
import { getBundle } from '@/assets/tileGeometry';
import { useSurfaceMaterial } from '../materials/surfaceMaterials';
import { FieldRegionsLayer3D } from '../terrain/FieldRegionsLayer3D';
import type { RoadSurfaceStates } from '../roads/roadPlayback';
import { NatureProps } from './NatureProps';
import { useFieldTerrain } from '../terrain/useFieldTerrain';
import { useShadowCaster, useShadowInvalidation } from '../lighting/shadowInvalidation';
import { writeShadowInstanceMatrix } from '../lighting/shadowInstanceMatrix';

interface TilesLayer3DProps {
  roadStates: RoadSurfaceStates;
  /** Клик по поставленному тайлу (координаты клетки) */
  onTileClick: (x: number, y: number, event: ThreeEvent<MouseEvent>) => void;
}

// 🧱 ПОДЛОЖКА
const SLAB_INSET = 0.1;

const Slabs = memo(({ placements }: { placements: readonly TilePlacement[] }) => {
  const ref = useRef<THREE.InstancedMesh>(null);
  const height = BOARD_MESH_PARAMS.baseHeight;
  const invalidate = useShadowInvalidation();

  const geometry = useMemo(
    () => new THREE.BoxGeometry(TILE_SIZE - SLAB_INSET * 2, height, TILE_SIZE - SLAB_INSET * 2),
    [height]
  );
  const material = useSurfaceMaterial('slab');
  useShadowCaster(geometry, placements.length);
  useEffect(() => () => geometry.dispose(), [geometry]);

  useLayoutEffect(() => {
    const instanced = ref.current;
    if (!instanced) return;
    const dummy = new THREE.Object3D();
    let changed = false;
    placements.forEach((placement, index) => {
      dummy.position.set(placement.col * TILE_SIZE, height / 2, placement.row * TILE_SIZE);
      dummy.updateMatrix();
      changed = writeShadowInstanceMatrix(instanced, index, dummy.matrix) || changed;
    });
    if (!changed && instanced.boundingSphere) return;
    instanced.instanceMatrix.needsUpdate = true;
    instanced.computeBoundingSphere();
    if (changed) invalidate?.('geometry');
  }, [placements, height, geometry, invalidate]);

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

// 🗺️ СЛОЙ
export const TilesLayer3D = memo(({ onTileClick, roadStates }: TilesLayer3DProps) => {
  const board = useGameStore((s) => s.board);
  const terrain = useFieldTerrain();
  const skipKey = useGameStore((s) => {
    const tile = s.placementAnimation?.tile;
    return tile ? `${tile.x},${tile.y}` : null;
  });

  const { placements, natureTiles } = useMemo(() => {
    const all: TilePlacement[] = [];
    const natureTiles: (TilePlacement & { bundle: TileBundle; seed?: string; surfaceKey: string })[] = [];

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
      natureTiles.push({
        ...placement, bundle, seed: tile.geometrySeed,
        surfaceKey: JSON.stringify([placement.key, tile.templateId, tile.geometrySeed]),
      });
    }

    return {
      placements: all,
      natureTiles,
    };
  }, [board, skipKey]);

  return (
    <>
      {!BOARD_MESH_PARAMS.boundaryWalls && <Slabs placements={placements} />}
      <FieldRegionsLayer3D />
      <NatureProps tiles={natureTiles} terrain={terrain} />
      {natureTiles.map(tile => (
        <TileMeshObject
          key={tile.surfaceKey}
          mesh={tile.bundle.mesh}
          placement={tile}
          roadSegments={tile.bundle.roadCurbs}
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
