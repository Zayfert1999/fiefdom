/** Загружает и хранит общую геометрию фигурок из игровых GLB. */
import { useEffect, useSyncExternalStore } from 'react';
import type { UnitTypeId } from '@fiefdom/shared/game/unitRegistry';
import * as THREE from 'three';
import { logger } from '@/utils/logger';
import { loadModelScene } from '../../models/modelLoader';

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
      throw new Error('В GLB фигурки ожидается один статический меш с материалом PlayerColor');
    }

    // Учитываем трансформации всей сцены один раз. Геометрия после этого принадлежит кешу.
    scene.updateMatrixWorld(true);
    const source = mesh.geometry;
    const position = source.getAttribute('position');
    if (!position || position.itemSize !== 3 || !position.count) {
      throw new Error('В GLB фигурки отсутствуют координаты вершин');
    }
    source.applyMatrix4(mesh.matrixWorld);
    for (let i = 0; i < position.count; i++) {
      if (!Number.isFinite(position.getX(i)) || !Number.isFinite(position.getY(i)) || !Number.isFinite(position.getZ(i))) {
        throw new Error('В GLB фигурки есть нечисловые или бесконечные координаты');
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

function createUnitModel(name: string) {
  const model = { url: `${import.meta.env.BASE_URL}models/${name}.glb` };
  const listeners = new Set<() => void>();
  let geometry: THREE.BufferGeometry | undefined;
  let loading: Promise<THREE.BufferGeometry | undefined> | undefined;
  return {
    bodyName: `${name}-body`,
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => { listeners.delete(notify); };
    },
    getSnapshot: () => geometry,
    load() {
      if (geometry) return Promise.resolve(geometry);
      return loading ??= loadModelScene(model).then(scene => {
        geometry = prepareMeepleGeometry(scene);
        for (const notify of listeners) notify();
        return geometry;
      }).catch((error: unknown) => {
        logger.error('assets', 'meeple-load-failed', 'Не удалось загрузить модель фигурки', {
          error, fields: { url: model.url },
        });
        return undefined;
      }).finally(() => {
        loading = undefined;
      });
    },
  };
}

const meepleModel = createUnitModel('meeple');
const unitModels = new Map<UnitTypeId, typeof meepleModel>([
  ['meeple', meepleModel],
  ['abbot', createUnitModel('abbot')],
]);

export function getUnitModel(unitType: UnitTypeId) {
  return unitModels.get(unitType) ?? meepleModel;
}

export const loadMeepleGeometry = meepleModel.load;

export function useUnitGeometry(model: ReturnType<typeof getUnitModel>) {
  useEffect(() => { void model.load(); }, [model]);
  return useSyncExternalStore(model.subscribe, model.getSnapshot);
}

/** После поворота фермера толщина становится высотой, а голова смотрит на север. */
export function lyingMeepleOffset({ min, max }: THREE.Box3): [number, number, number] {
  return [0, -min.z, (min.y + max.y) / 2];
}

// Резерв до асинхронной загрузки. Проверяется по обеим игровым GLB.
const initialFrame = { height: 23.6, hitRadius: 15 };
const frames = new WeakMap<THREE.BufferGeometry, ReturnType<typeof measureUnitFrame>>();

/** Радиус проекции измеряем по вершинам, чтобы не учитывать пустые углы габаритного бокса. */
export function measureUnitFrame(geometry: THREE.BufferGeometry) {
  const box = geometry.boundingBox!;
  const centerY = lyingMeepleOffset(box)[2];
  const vertices = geometry.getAttribute('position');
  let standing = 0, lying = 0;
  for (let i = 0; i < vertices.count; i++) {
    const x = vertices.getX(i);
    standing = Math.max(standing, Math.hypot(x, vertices.getZ(i)));
    lying = Math.max(lying, Math.hypot(x, vertices.getY(i) - centerY));
  }
  // Для камеры, очков и выбора сохраняем общий запас обеих поз без скачка при повороте.
  return {
    height: Math.max(box.max.y, box.max.z - box.min.z),
    hitRadius: Math.max(initialFrame.hitRadius, Math.max(standing, lying) / Math.cos(Math.PI / 12)),
    standing, lying,
  };
}

export function unitFrame(unitType: UnitTypeId) {
  const geometry = getUnitModel(unitType).getSnapshot();
  if (!geometry) return initialFrame;
  let frame = frames.get(geometry);
  if (!frame) {
    frame = measureUnitFrame(geometry);
    frames.set(geometry, frame);
  }
  return frame;
}
