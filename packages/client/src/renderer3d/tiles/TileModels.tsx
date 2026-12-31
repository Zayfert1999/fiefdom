/**
 * Инстансы монастырей и неинтерактивных моделей дорожных перекрёстков. Каждый шаблон тайла задаёт локальное
 * положение модели, а матрицы экземпляров добавляют поворот и клетку доски.
 * Масштаб перекрёстка общий с расчётом его отступа для растительности.
 */
import { useLayoutEffect, useRef } from 'react';
import type { ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import { tileYaw, type TileMeshData, type TileModelSite } from '@/geometry/tile/tileMesh';
import type { TilePlacement, InstanceHit } from '@/renderer3d/tiles/TileMeshObjects';
import { useSurfaceMaterial } from '../materials/surfaceMaterials';
import { useShadowCaster } from '../lighting/shadowInvalidation';
import { junctionModelScale } from '@/geometry/tile/decorBounds';
import { getTileModel, hasTileModel, useTileDecorReady } from './tileModelRegistry';

const skipRaycast = () => {};
const origin: readonly TilePlacement[] = [{ key: 'origin', col: 0, row: 0, rotation: 0 }];

interface ModelProps {
  wireframe?: boolean;
  placements?: readonly TilePlacement[];
  onHover?: (hit: InstanceHit | null) => void;
  onClick?: (hit: InstanceHit, event: ThreeEvent<MouseEvent>) => void;
}

function ModelBatch({ site, wireframe, placements = origin, onHover, onClick }: ModelProps & { site: TileModelSite }) {
  // Геометрией владеет реестр. Одна и та же ссылка используется доской,
  // предпросмотром и анимацией установки в течение всей сессии.
  const { geometry } = getTileModel(site.kind);
  const material = useSurfaceMaterial('structure', wireframe);
  const ref = useRef<THREE.InstancedMesh>(null);
  useShadowCaster(geometry, placements, site, wireframe);
  useLayoutEffect(() => {
    const batch = ref.current;
    if (!batch) return;
    const tile = new THREE.Object3D();
    const scale = (site.kind === 'monastery' || site.kind === 'garden') ? site.worldScale : junctionModelScale(site.kind, site.size);
    const local = new THREE.Matrix4().makeScale(scale, scale, scale);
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
    raycast={site.kind === 'monastery' ? THREE.InstancedMesh.prototype.raycast : skipRaycast}
    onPointerMove={site.kind === 'monastery' && onHover ? (event) => {
      if (event.instanceId == null) return;
      event.stopPropagation();
      onHover({ placement: placements[event.instanceId], group: site.group });
    } : undefined}
    onPointerOut={site.kind === 'monastery' && onHover ? () => onHover(null) : undefined}
    onClick={site.kind === 'monastery' && onClick ? (event) => {
      if (event.instanceId != null) onClick({ placement: placements[event.instanceId], group: site.group }, event);
    } : undefined}
  />;
}

export function TileModels({ mesh, ...props }: ModelProps & { mesh: TileMeshData }) {
  const ready = useTileDecorReady();
  return <>{mesh.modelSites?.map(site =>
    (site.kind === 'monastery' || site.kind === 'garden' || (ready && hasTileModel(site.kind))) &&
    <ModelBatch key={site.id} site={site} {...props} />
  )}</>;
}
