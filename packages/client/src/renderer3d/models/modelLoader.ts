/** Загружает GLB и готовит общие атрибуты Painterly, трансформации, габариты и якоря. */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { structureFinishes } from '../materials/surfaceAttributes';

export interface ModelDefinition {
  url: string;
  slots: Readonly<Record<string, keyof typeof structureFinishes>>;
}

const loader = new GLTFLoader();
export async function loadModelScene(model: Pick<ModelDefinition, 'url'>): Promise<THREE.Group> {
  const { scene } = await loader.loadAsync(model.url);
  return scene;
}

/** Узлы и геометрию переводим в общую систему координат сцены GLB. */
export function prepareModel(scene: THREE.Object3D, model: ModelDefinition) {
  scene.updateMatrixWorld(true);
  const anchors: Record<string, readonly [number, number, number]> = {};
  const parts: THREE.BufferGeometry[] = [];
  scene.traverse((node) => {
    if (node.name.startsWith('Anchor_')) {
      anchors[node.name] = new THREE.Vector3().setFromMatrixPosition(node.matrixWorld).toArray();
      return;
    }
    if (!(node instanceof THREE.Mesh)) return;
    const slot = Array.isArray(node.material) ? undefined : node.material.name;
    const role = slot && Object.prototype.hasOwnProperty.call(model.slots, slot) ? model.slots[slot] : undefined;
    if (!role) throw new Error(`Неизвестный слот материала "${slot}" в ${model.url}`);
    const { color, roughness } = structureFinishes[role];
    const part = new THREE.BufferGeometry();
    for (const name of ['position', 'normal']) {
      part.setAttribute(name, node.geometry.getAttribute(name).clone());
    }
    part.setIndex(node.geometry.index);
    part.applyMatrix4(node.matrixWorld);
    const position = part.getAttribute('position');
    const count = position.count;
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
  // Габариты считаются по вершинам видимых мешей. Положение вспомогательных
  // узлов не расширяет коробку, даже если якорь вынесен перед фасадом.
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox!;
  return { geometry, metadata: { bounds: { min: min.toArray(), max: max.toArray() }, anchors } };
}
