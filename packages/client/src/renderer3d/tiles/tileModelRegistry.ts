/**
 * Реестр архитектурных GLB. Загружает и подготавливает модель один раз,
 * а чистому геометрическому пайплайну передаёт только габариты и якоря.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { setMonasteryModelMetadata } from '@/assets/tileGeometry';
import type { ModelMetadata } from '@/geometry/tile/types';
import { structureFinishes } from '../materials/surfaceAttributes';

interface TileModel {
  url: string;
  slots: Readonly<Record<string, keyof typeof structureFinishes>>;
}

export const tileModels = {
  monastery: {
    url: `${import.meta.env.BASE_URL}models/monastery.glb`,
    slots: {
      'Limewashed sandstone': 'houseWall',
      'Burnt terracotta': 'roof',
      'Recess shadow': 'recess',
    },
  },
} satisfies Record<string, TileModel>;

type TileModelKind = keyof typeof tileModels;
interface PreparedTileModel {
  readonly geometry: THREE.BufferGeometry;
  readonly metadata: ModelMetadata;
}

const prepared = new Map<TileModelKind, PreparedTileModel>();
const flagModel = {
  url: `${import.meta.env.BASE_URL}models/city_flag.glb`,
  slots: { FlagPole: 'recess', PlayerColor: 'cloth' },
} satisfies TileModel;

let flagParts: { pole: THREE.BufferGeometry; cloth: THREE.BufferGeometry } | undefined;

export function getCityFlagModel() {
  if (!flagParts) throw new Error('Модель городского флага ещё не загружена');
  return flagParts;
}

async function loadCityFlagModel() {
  const { scene } = await new GLTFLoader().loadAsync(flagModel.url);
  scene.updateMatrixWorld(true);
  // Обе детали отсчитываются от основания древка. Отдельная геометрия
  // полотна позволяет менять только её цвет для каждого экземпляра.
  const part = (name: string) => {
    const node = scene.getObjectByName(name);
    if (!(node instanceof THREE.Mesh)) throw new Error(`В модели флага отсутствует ${name}`);
    return prepareTileModel(node, flagModel).geometry;
  };
  flagParts = { pole: part('Flag_Pole'), cloth: part('Flag_Cloth') };
}

let loading: Promise<void> | undefined;

/** До запуска приложения ждём и геометрию, и метаданные одного и того же GLB. */
export function loadTileModels(): Promise<void> {
  return loading ??= Promise.all([loadCityFlagModel(), ...(Object.keys(tileModels) as TileModelKind[]).map(async (kind) => {
    const model = tileModels[kind];
    const { scene } = await new GLTFLoader().loadAsync(model.url);
    const result = prepareTileModel(scene, model);
    if (kind === 'monastery') {
      if (!result.metadata.anchors.Anchor_Entrance) {
        throw new Error(`В модели ${model.url} отсутствует узел Anchor_Entrance`);
      }
      setMonasteryModelMetadata(result.metadata);
    }
    prepared.set(kind, result);
  })]).then(() => undefined);
}

export function getTileModel(kind: TileModelKind): PreparedTileModel {
  const model = prepared.get(kind);
  if (!model) throw new Error(`Модель ${kind} ещё не загружена`);
  return model;
}

/** Узлы и геометрию переводим в общую систему координат сцены GLB. */
export function prepareTileModel(scene: THREE.Object3D, model: TileModel): PreparedTileModel {
  scene.updateMatrixWorld(true);
  const anchors: Record<string, readonly [number, number, number]> = {};
  const parts: THREE.BufferGeometry[] = [];
  scene.traverse((node) => {
    if (node.name.startsWith('Anchor_')) {
      anchors[node.name] = new THREE.Vector3().setFromMatrixPosition(node.matrixWorld).toArray();
      return;
    }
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
