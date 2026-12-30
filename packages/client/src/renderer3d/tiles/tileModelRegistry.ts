/** Загружает GLB-модели тайлов, включая щиты городов, и публикует геометрию, палитру и габариты. */
import { setGardenModelBounds, setMonasteryModelMetadata } from '@/assets/tileGeometry';
import type { JunctionKind } from '@/geometry/tile/roads/junctionPlacement';
import type { ModelMetadata } from '@/geometry/tile/types';
import { loadModelScene, prepareModel, type ModelDefinition } from '../models/modelLoader';

const nature = (name: string, gradient: ModelDefinition['gradient'], slots: ModelDefinition['slots']): ModelDefinition => ({
  url: `${import.meta.env.BASE_URL}models/nature/${name}.glb`, slots, gradient,
});
const leafy = { foliage: 'foliage', wood: 'wood' } as const;
const foliage = { foliage: 'foliage' } as const;
const stone = { stone: 'stone' } as const;

export const natureModels = {
  trees: {
    tree_oak: nature('tree_oak', 'trees', leafy),
    tree_poplar: nature('tree_poplar', 'trees', leafy),
    tree_pine: nature('tree_pine', 'trees', { conifer: 'conifer', wood: 'wood' }),
    tree_branching: nature('tree_branching', 'trees', leafy),
  },
  bushes: {
    bush_01: nature('bush_01', 'bushes', foliage),
    bush_02: nature('bush_02', 'bushes', foliage),
    bush_03: nature('bush_03', 'bushes', foliage),
    bush_04: nature('bush_04', 'bushes', foliage),
  },
  rocks: {
    rock_01: nature('rock_01', 'rocks', stone),
    rock_02: nature('rock_02', 'rocks', stone),
    rock_03: nature('rock_03', 'rocks', stone),
    rock_04: nature('rock_04', 'rocks', stone),
  },
};

export const tileModels = {
  ...natureModels.trees,
  ...natureModels.bushes,
  ...natureModels.rocks,
  fountain: { url: `${import.meta.env.BASE_URL}models/fountain.glb`, gradient: 'wells', slots: { Stone: 'stone', Water: 'water' } },
  well_open: { url: `${import.meta.env.BASE_URL}models/well_open.glb`, gradient: 'wells', slots: { Stone: 'stone', Recess: 'recess' } },
  well_bucket: {
    gradient: 'wells',
    url: `${import.meta.env.BASE_URL}models/well_bucket.glb`,
    slots: { Stone: 'stone', Recess: 'recess', Wood: 'wood', 'Wood Light': 'lightWood' },
  },
  well_roof: { url: `${import.meta.env.BASE_URL}models/well_roof.glb`, gradient: 'wells', slots: { Stone: 'stone', Recess: 'recess', Wood: 'wood', Roof: 'roof' } },
  signpost: {
    gradient: 'roadProps',
    url: `${import.meta.env.BASE_URL}models/signpost.glb`,
    slots: { Wood: 'wood', 'Wood Light': 'lightWood' },
  },
  shield: {
    url: `${import.meta.env.BASE_URL}models/shield.glb`,
    slots: { 'Shield Face': 'shieldFace', 'Shield Rim': 'shieldRim' },
  },
  garden: {
    gradient: 'garden',
    url: `${import.meta.env.BASE_URL}models/garden_01.glb`,
    slots: { Violet: 'gardenViolet', Gold: 'gardenGold', Cream: 'gardenCream',
      Red: 'gardenRed', Stone: 'stone', foliage: 'foliage', Path: 'gardenPath' },
  },
  monastery: {
    gradient: 'monastery',
    url: `${import.meta.env.BASE_URL}models/monastery.glb`,
    slots: {
      'Limewashed sandstone': 'houseWall',
      'Burnt terracotta': 'roof',
      'Recess shadow': 'recess',
    },
  } satisfies ModelDefinition,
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
    if (kind === 'garden') setGardenModelBounds(result.metadata.bounds);
    prepared.set(kind, result);
  })).then(() => undefined);
}

export function getTileModel(kind: TileModelKind): PreparedTileModel {
  const model = prepared.get(kind);
  if (!model) throw new Error(`Модель ${kind} ещё не загружена`);
  return model;
}

/** Все колодцы масштабируются по общему диаметру основания, указатель — по своему размаху. */
export function junctionModelScale(kind: JunctionKind, size: number,
  lookup: (reference: 'signpost' | 'well_open') => PreparedTileModel = getTileModel): number {
  const { bounds } = lookup(kind === 'signpost' ? 'signpost' : 'well_open').metadata;
  return size / (bounds.max[0] - bounds.min[0]);
}

/** Радиус описанной окружности горизонтальных габаритов относительно опоры. */
export function modelFootprintRadius({ min, max }: ModelMetadata['bounds']): number {
  return Math.hypot(Math.max(-min[0], max[0]), Math.max(-min[2], max[2]));
}
