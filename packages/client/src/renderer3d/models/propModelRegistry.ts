/** Реестр декоративных моделей. Хранит общие геометрии флагов и придорожных столбиков. */
import * as THREE from 'three';
import { loadModelScene, prepareModel, type ModelDefinition } from './modelLoader';

const flagModel = {
  url: `${import.meta.env.BASE_URL}models/city_flag.glb`,
  slots: { FlagPole: 'wood', PlayerColor: 'cloth' },
} satisfies ModelDefinition;

export function prepareCityFlagModel(scene: THREE.Group) {
  scene.updateMatrixWorld(true);
  // Сохраняем обе части в общей системе координат с origin у основания.
  const part = (name: string, slot: keyof typeof flagModel.slots) => {
    const node = scene.getObjectByName(name);
    if (!(node instanceof THREE.Mesh) || Array.isArray(node.material) || node.material.name !== slot) {
      throw new Error(`В модели флага ожидается меш ${name} со слотом ${slot}`);
    }
    return prepareModel(node, flagModel);
  };
  const pole = part('Flag_Pole', 'FlagPole').geometry;
  const { geometry: cloth, metadata: { bounds } } = part('Flag_Cloth', 'PlayerColor');
  const width = bounds.max[0] - bounds.min[0];
  const height = bounds.max[1] - bounds.min[1];
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    pole.dispose();
    cloth.dispose();
    throw new Error('В модели флага полотно должно иметь ненулевую ширину и высоту');
  }
  return { pole, cloth, clothBounds: new THREE.Vector4(bounds.min[0], bounds.min[1], width, height) };
}

let flag: ReturnType<typeof prepareCityFlagModel> | undefined;
let loading: Promise<ReturnType<typeof prepareCityFlagModel>> | undefined;

export function getCityFlagModel() {
  return flag;
}

export function loadCityFlagModel() {
  return loading ??= loadModelScene(flagModel).then(scene => {
    flag = prepareCityFlagModel(scene);
    return flag;
  }).catch((error: unknown) => {
    loading = undefined;
    throw error;
  });
}

const bollardModel = {
  url: `${import.meta.env.BASE_URL}models/road_bollard.glb`,
  slots: { Stone: 'stone', PlayerColor: 'cloth' },
} satisfies ModelDefinition;

export function prepareRoadBollardModel(scene: THREE.Group) {
  scene.updateMatrixWorld(true);
  const part = (name: string, slot: keyof typeof bollardModel.slots) => {
    const node = scene.getObjectByName(name);
    if (!(node instanceof THREE.Mesh) || Array.isArray(node.material) || node.material.name !== slot) {
      throw new Error(`В модели столбика ожидается меш ${name} со слотом ${slot}`);
    }
    return prepareModel(node, { ...bollardModel, gradient: slot === 'Stone' ? 'roadProps' : undefined }).geometry;
  };
  const stone = part('Bollard_Stone', 'Stone');
  const band = part('Bollard_Color', 'PlayerColor');
  const bounds = new THREE.Box3().union(stone.boundingBox!).union(band.boundingBox!);
  const size = bounds.getSize(new THREE.Vector3());
  if ([size.x, size.y, size.z].some(value => !Number.isFinite(value) || value <= 0)) {
    stone.dispose();
    band.dispose();
    throw new Error('В модели столбика ожидаются ненулевые габариты по трём осям');
  }
  return { stone, band, size };
}

let bollard: ReturnType<typeof prepareRoadBollardModel> | undefined;
let loadingBollard: Promise<ReturnType<typeof prepareRoadBollardModel>> | undefined;

export function getRoadBollardModel() {
  return bollard;
}

export function loadRoadBollardModel() {
  return loadingBollard ??= loadModelScene(bollardModel).then(scene => {
    bollard = prepareRoadBollardModel(scene);
    return bollard;
  }).catch((error: unknown) => {
    loadingBollard = undefined;
    throw error;
  });
}
