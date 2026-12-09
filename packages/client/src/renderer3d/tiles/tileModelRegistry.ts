/** Сопоставляет материалы моделей тайлов с палитрой и передаёт геометрии габариты и якоря монастыря. */
import { setMonasteryModelMetadata } from '@/assets/tileGeometry';
import { loadModelScene, prepareModel, type ModelDefinition } from '../models/modelLoader';

export const tileModels = {
  well_open: { url: `${import.meta.env.BASE_URL}models/well_open.glb`, slots: { Stone: 'stone', Recess: 'recess' } },
  well_bucket: {
    url: `${import.meta.env.BASE_URL}models/well_bucket.glb`,
    slots: { Stone: 'stone', Recess: 'recess', Wood: 'wood', 'Wood Light': 'lightWood' },
  },
  well_roof: { url: `${import.meta.env.BASE_URL}models/well_roof.glb`, slots: { Stone: 'stone', Recess: 'recess', Wood: 'wood', Roof: 'roof' } },
  signpost: {
    url: `${import.meta.env.BASE_URL}models/signpost.glb`,
    slots: { Wood: 'wood', 'Wood Light': 'lightWood' },
  },
  monastery: {
    url: `${import.meta.env.BASE_URL}models/monastery.glb`,
    slots: {
      'Limewashed sandstone': 'houseWall',
      'Burnt terracotta': 'roof',
      'Recess shadow': 'recess',
    },
  },
} satisfies Record<string, ModelDefinition>;

type TileModelKind = keyof typeof tileModels;
type PreparedTileModel = ReturnType<typeof prepareModel>;

const prepared = new Map<TileModelKind, PreparedTileModel>();
let loading: Promise<void> | undefined;

/** До запуска приложения ждём и геометрию, и метаданные одного и того же GLB. */
export function loadTileModels(): Promise<void> {
  return loading ??= Promise.all((Object.keys(tileModels) as TileModelKind[]).map(async (kind) => {
    const model = tileModels[kind];
    const scene = await loadModelScene(model);
    const result = prepareModel(scene, model);
    if (kind === 'monastery') {
      if (!result.metadata.anchors.Anchor_Entrance) {
        throw new Error(`В модели ${model.url} отсутствует узел Anchor_Entrance`);
      }
      setMonasteryModelMetadata(result.metadata);
    }
    prepared.set(kind, result);
  })).then(() => undefined);
}

export function getTileModel(kind: TileModelKind): PreparedTileModel {
  const model = prepared.get(kind);
  if (!model) throw new Error(`Модель ${kind} ещё не загружена`);
  return model;
}
