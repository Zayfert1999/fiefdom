/** Реестр декоративных моделей. Хранит общие геометрии древка и полотна для всех сцен. */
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
