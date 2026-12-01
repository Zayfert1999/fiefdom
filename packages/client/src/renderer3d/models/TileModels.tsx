import { Suspense, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useGLTF } from '@react-three/drei';
import type { ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { TILE_SIZE } from '@fiefdom/shared/core/constants';
import { tileYaw, type TileMeshData, type TileModelSite } from '@/core/geometry/tileMesh';
import type { TilePlacement, InstanceHit } from '@/components/TileMeshObjects';
import { useSurfaceMaterial } from '../surfaceMaterials';
import { prepareTileModel, tileModels } from './tileModelRegistry';

const origin: readonly TilePlacement[] = [{ key: 'origin', col: 0, row: 0, rotation: 0 }];

interface ModelProps {
  wireframe?: boolean;
  placements?: readonly TilePlacement[];
  onHover?: (hit: InstanceHit | null) => void;
  onClick?: (hit: InstanceHit, event: ThreeEvent<MouseEvent>) => void;
}

function ModelBatch({ site, wireframe, placements = origin, onHover, onClick }: ModelProps & { site: TileModelSite }) {
  const model = tileModels[site.kind];
  const { scene } = useGLTF(model.url);
  const geometry = useMemo(() => prepareTileModel(scene, model), [scene, model]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const material = useSurfaceMaterial('structure', wireframe);
  const ref = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const batch = ref.current;
    if (!batch) return;
    const tile = new THREE.Object3D();
    const local = new THREE.Matrix4().makeScale(site.size, site.size, site.size);
    local.premultiply(new THREE.Matrix4().makeRotationY(tileYaw(site.rotation)));
    local.setPosition(site.x, site.y, site.z);
    for (const [i, p] of placements.entries()) {
      tile.position.set(p.col * TILE_SIZE, 0, p.row * TILE_SIZE);
      tile.rotation.y = tileYaw(p.rotation);
      tile.updateMatrix();
      batch.setMatrixAt(i, tile.matrix.multiply(local));
    }
    batch.instanceMatrix.needsUpdate = true;
    batch.computeBoundingSphere();
  }, [placements, site, geometry]);
  return <instancedMesh ref={ref} name={site.kind} args={[geometry, material, placements.length]} castShadow receiveShadow
    onPointerMove={onHover && ((event) => {
      if (event.instanceId == null) return;
      event.stopPropagation();
      onHover({ placement: placements[event.instanceId], group: site.group });
    })}
    onPointerOut={onHover && (() => onHover(null))}
    onClick={onClick && ((event) => {
      if (event.instanceId != null) onClick({ placement: placements[event.instanceId], group: site.group }, event);
    })}
  />;
}

export function TileModels({ mesh, ...props }: ModelProps & { mesh: TileMeshData }) {
  return <Suspense fallback={null}>{mesh.modelSites?.map(site =>
    <ModelBatch key={site.group.featureId} site={site} {...props} />
  )}</Suspense>;
}
