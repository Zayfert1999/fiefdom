// Параметры геометрии Geometry Lab и отложенный снимок для перестроения сцены.
import { useDeferredValue, useMemo } from 'react';
import { hashGeometryParams, parseGeometryParams, type GeometryParams } from '@/geometry/config/geometryParams';
import { GEOMETRY_PARAMS } from '@/geometry/config/loadedGeometryParams';
import type { WallParams, WallBodyParams, TowerParams, GateParams, MerlonParams } from '@/geometry/city/walls/wallParams';
import type { TownParams, TownSquareParams, TownStreetParams, TownHouseParams, TownSdfParams } from '@/geometry/city/town/townParams';
import { usePreset } from './usePreset';

export interface WallParamsPatch {
  enabled?: boolean;
  innerRings?: boolean;
  wall?: Partial<WallBodyParams>;
  tower?: Partial<TowerParams>;
  gate?: Partial<GateParams>;
  merlon?: Partial<MerlonParams>;
}

function mergeWallParams(current: WallParams, patch: WallParamsPatch): WallParams {
  return {
      ...current,
      ...patch,
      wall: { ...current.wall, ...patch.wall },
      tower: { ...current.tower, ...patch.tower },
      gate: { ...current.gate, ...patch.gate },
      merlon: { ...current.merlon, ...patch.merlon },
  };
}

export interface TownParamsPatch {
  enabled?: boolean;
  seed?: string;
  edgeInset?: number;
  square?: Partial<TownSquareParams>;
  streets?: Partial<TownStreetParams>;
  houses?: Partial<TownHouseParams>;
  sdf?: Partial<TownSdfParams>;
}

function mergeTownParams(current: TownParams, patch: TownParamsPatch): TownParams {
  return {
      ...current,
      ...patch,
      square: { ...current.square, ...patch.square },
      streets: { ...current.streets, ...patch.streets },
      houses: { ...current.houses, ...patch.houses },
      sdf: { ...current.sdf, ...patch.sdf },
  };
}

export type MeshParamsPatch = Partial<Omit<GeometryParams['mesh'], 'heights' | 'terrain'>> & {
  heights?: Partial<GeometryParams['mesh']['heights']>;
  terrain?: Partial<GeometryParams['mesh']['terrain']>;
};

export function useSandboxParams() {
  const preset = usePreset<GeometryParams>(GEOMETRY_PARAMS, parseGeometryParams);
  const { params, update } = preset;

  const deferredParams = useDeferredValue(params);
  const tileParamsKey = useMemo(() => hashGeometryParams(deferredParams, 'tile'), [deferredParams]);
  // Части пресета вне хэша используются сценой отдельно и не инвалидируют бандл тайла.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- идентичность держится по хэшу бандла
  const tileParams = useMemo(() => deferredParams, [tileParamsKey]);

  const actions = useMemo(() => {
    const patch = <K extends keyof GeometryParams>(key: K, value: Partial<GeometryParams[K]>) =>
      update(previous => ({ ...previous, [key]: { ...previous[key], ...value } }));
    const reset = (key: keyof GeometryParams) => update(previous => ({ ...previous, [key]: GEOMETRY_PARAMS[key] }));

    const resetShapes = (group: 'road' | 'monastery') => {
      const { monastery, road } = GEOMETRY_PARAMS.shapes;
      update((prev) => ({
        ...prev,
        shapes: group === 'monastery'
          ? {
              ...prev.shapes,
              monastery: { ...monastery },
              road: {
                ...prev.shapes.road,
                entranceWidthRatio: road.entranceWidthRatio,
                entranceTaperLength: road.entranceTaperLength,
              },
            }
          : {
              ...prev.shapes,
              road: {
                ...road,
                entranceWidthRatio: prev.shapes.road.entranceWidthRatio,
                entranceTaperLength: prev.shapes.road.entranceTaperLength,
              },
            },
      }));
    };

    return {
      patch,
      reset,
      resetShapes,
      patchShapes: <K extends keyof GeometryParams['shapes']>(group: K, value: Partial<GeometryParams['shapes'][K]>) =>
        update(previous => ({
          ...previous,
          shapes: { ...previous.shapes, [group]: { ...previous.shapes[group], ...value } },
        })),
      resetJunction: () => update(previous => ({
        ...previous, junction: GEOMETRY_PARAMS.junction, junctionProps: GEOMETRY_PARAMS.junctionProps,
      })),
      patchMesh: (value: MeshParamsPatch) => update(previous => ({
        ...previous,
        mesh: {
          ...previous.mesh,
          ...value,
          heights: { ...previous.mesh.heights, ...value.heights },
          terrain: { ...previous.mesh.terrain, ...value.terrain },
        },
      })),
      patchWalls: (value: WallParamsPatch) => update(previous => ({ ...previous, walls: mergeWallParams(previous.walls, value) })),
      patchTown: (value: TownParamsPatch) => update(previous => ({ ...previous, town: mergeTownParams(previous.town, value) })),
    };
  }, [update]);

  return { ...preset, deferredParams, tileParams, isPending: params !== deferredParams, actions };
}

export type SandboxParamsApi = ReturnType<typeof useSandboxParams>;
