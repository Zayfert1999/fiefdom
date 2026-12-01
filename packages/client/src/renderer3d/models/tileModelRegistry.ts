import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MONASTERY_SKIRT } from '@/core/geometry/monasteryGround';
import { structureFinishes } from '../surfaceAttributes';

interface TileModel {
  url: string;
  groundSkirt?: number;
  slots: Readonly<Record<string, keyof typeof structureFinishes>>;
}

export const tileModels = {
  monastery: {
    url: `${import.meta.env.BASE_URL}models/monastery.glb`,
    groundSkirt: MONASTERY_SKIRT,
    slots: {
      'Limewashed sandstone': 'houseWall',
      'Burnt terracotta': 'roof',
      'Recess shadow': 'recess',
    },
  },
} satisfies Record<string, TileModel>;

/** Применяем трансформации узлов и слоты материалов, чтобы отрисовать модель одним вызовом с шейдером построек. */
export function prepareTileModel(scene: THREE.Group, model: TileModel): THREE.BufferGeometry {
  scene.updateMatrixWorld(true);
  const parts: THREE.BufferGeometry[] = [];
  scene.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    const role = model.slots[node.material.name];
    if (!role) throw new Error(`Unknown material slot "${node.material.name}" in ${model.url}`);
    const { color, roughness } = structureFinishes[role];
    const part = new THREE.BufferGeometry();
    for (const name of ['position', 'normal']) {
      part.setAttribute(name, node.geometry.getAttribute(name).clone());
    }
    part.setIndex(node.geometry.index);
    part.applyMatrix4(node.matrixWorld);
    const position = part.getAttribute('position');
    const count = position.count;
    if (model.groundSkirt) {
      // Продлеваем стены ниже поверхности поля, сохраняя начало координат модели у порога.
      for (let i = 0; i < count; i++) {
        if (Math.abs(position.getY(i)) < 1e-5) position.setY(i, -model.groundSkirt);
      }
    }
    const colors = new Float32Array(count * 3);
    const surface = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      color.toArray(colors, i * 3);
      surface[i * 2] = roughness;
    }
    part.setAttribute('aPaintColor', new THREE.BufferAttribute(colors, 3));
    part.setAttribute('aPaintSurface', new THREE.BufferAttribute(surface, 2));
    parts.push(part.index ? part.toNonIndexed() : part);
  });
  const geometry = mergeGeometries(parts);
  if (!geometry) throw new Error(`Invalid tile model geometry in ${model.url}`);
  return geometry;
}
