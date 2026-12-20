/** Загружает и хранит общую геометрию мипла из игрового GLB. */
import { useSyncExternalStore } from 'react';
import * as THREE from 'three';
import { logger } from '@/utils/logger';
import { loadModelScene } from '../../models/modelLoader';

const model = { url: `${import.meta.env.BASE_URL}models/meeple.glb` };
const listeners = new Set<() => void>();
let geometry: THREE.BufferGeometry | undefined;
let loading: Promise<THREE.BufferGeometry | undefined> | undefined;

export function prepareMeepleGeometry(scene: THREE.Group): THREE.BufferGeometry {
  const meshes: THREE.Mesh[] = [];
  scene.traverse(node => {
    if (node instanceof THREE.Mesh) meshes.push(node);
  });

  let retained: THREE.BufferGeometry | undefined;
  try {
    const [mesh] = meshes;
    if (meshes.length !== 1 || mesh instanceof THREE.SkinnedMesh || mesh instanceof THREE.InstancedMesh ||
      Object.keys(mesh.geometry.morphAttributes).length || Array.isArray(mesh.material) ||
      mesh.material.name !== 'PlayerColor') {
      throw new Error('В GLB мипла ожидается один статический меш с материалом PlayerColor');
    }

    // Учитываем трансформации всей сцены один раз. Геометрия после этого принадлежит кешу.
    scene.updateMatrixWorld(true);
    const source = mesh.geometry;
    const position = source.getAttribute('position');
    if (!position || position.itemSize !== 3 || !position.count) {
      throw new Error('В GLB мипла отсутствуют координаты вершин');
    }
    source.applyMatrix4(mesh.matrixWorld);
    for (let i = 0; i < position.count; i++) {
      if (!Number.isFinite(position.getX(i)) || !Number.isFinite(position.getY(i)) || !Number.isFinite(position.getZ(i))) {
        throw new Error('В GLB мипла есть нечисловые или бесконечные координаты');
      }
    }
    source.computeBoundingBox();
    source.computeBoundingSphere();
    retained = source;
    return retained;
  } finally {
    const geometries = new Set(meshes.map(mesh => mesh.geometry));
    const materials = new Set(meshes.flatMap(mesh => mesh.material));
    const textures = new Set<THREE.Texture>();
    for (const material of materials) {
      for (const value of Object.values(material)) {
        if (value instanceof THREE.Texture) textures.add(value);
      }
      material.dispose();
    }
    for (const texture of textures) texture.dispose();
    for (const source of geometries) {
      if (source !== retained) source.dispose();
    }
  }
}

export function loadMeepleGeometry(): Promise<THREE.BufferGeometry | undefined> {
  if (geometry) return Promise.resolve(geometry);
  return loading ??= loadModelScene(model).then(scene => {
    const prepared = prepareMeepleGeometry(scene);
    geometry = prepared;
    for (const notify of listeners) notify();
    return prepared;
  }).catch((error: unknown) => {
    logger.error('assets', 'meeple-load-failed', 'Не удалось загрузить модель мипла', {
      error, fields: { url: model.url },
    });
    return undefined;
  }).finally(() => {
    loading = undefined;
  });
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
}

function getSnapshot() {
  return geometry;
}

export function useMeepleGeometry() {
  return useSyncExternalStore(subscribe, getSnapshot);
}

/** После поворота фермера толщина становится высотой, а голова смотрит на север. */
export function lyingMeepleOffset({ min, max }: THREE.Box3): [number, number, number] {
  return [0, -min.z, (min.y + max.y) / 2];
}
