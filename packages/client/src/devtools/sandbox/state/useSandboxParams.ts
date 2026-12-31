// 🎛 СОСТОЯНИЕ ПАРАМЕТРОВ ПЕСОЧНИЦЫ
// Хранит GeometryParams, включая природные пропсы и дорожную кладку, копию «как в файле»
// для индикации несохранённых изменений, общие профили шума.
// Раздел перекрёстков управляет и размерами дорожных декораций.
// Вьюхи и панели получают значения и `actions`, сами состояние не держат.
import { useCallback, useDeferredValue, useMemo, useState } from 'react';
import type {
  CommonNoiseSettings,
  JunctionParams,
  ShapeParams,
  SpotParams,
  TessellationParams,
} from '@/geometry/index.ts';
import type { WallParams, WallBodyParams, TowerParams, GateParams, MerlonParams } from '@/geometry/city/walls/wallParams';
import type { TownParams, TownSquareParams, TownStreetParams, TownHouseParams, TownSdfParams } from '@/geometry/city/town/townParams';
import {
  cloneGeometryParams,
  hashGeometryParams,
  parseGeometryParams,
  type GeometryParams,
} from '@/geometry/config/geometryParams';
import { GEOMETRY_PARAMS } from '@/geometry/config/loadedGeometryParams';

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

export const useSandboxParams = () => {
  const [{ params, error }, setState] = useState(() => ({ params: cloneGeometryParams(GEOMETRY_PARAMS), error: '' }));
  const setParams = useCallback((update: GeometryParams | ((previous: GeometryParams) => GeometryParams)) => {
    setState(previous => {
      try {
        const next = typeof update === 'function' ? update(previous.params) : update;
        return { params: parseGeometryParams(next).params, error: '' };
      } catch (error) {
        return { params: previous.params, error: error instanceof Error ? error.message : String(error) };
      }
    });
  }, []);
  /** Что лежит в файле сейчас: обновляется после «Сохранить» и «Загрузить» */
  const [savedParams, setSavedParams] = useState<GeometryParams>(() => cloneGeometryParams(GEOMETRY_PARAMS));

  // Пока ползунок тянут, тяжёлый пайплайн (булевы операции + 3D) догоняет с задержкой
  const deferredParams = useDeferredValue(params);
  const isPending = params !== deferredParams;

  const dirty = useMemo(
    () => hashGeometryParams(params) !== hashGeometryParams(savedParams),
    [params, savedParams]
  );

  const patchShapes = useCallback(
    <G extends keyof ShapeParams>(group: G, patch: Partial<ShapeParams[G]>) =>
      setParams((prev) =>
        ({ ...prev, shapes: { ...prev.shapes, [group]: { ...prev.shapes[group], ...patch } } })
      ),
    [setParams]
  );

  const patchNoise = useCallback(
    (patch: Partial<CommonNoiseSettings>) => setParams((prev) => ({ ...prev, noise: { ...prev.noise, ...patch } })),
    [setParams]
  );
  const patchTess = useCallback(
    (patch: Partial<TessellationParams>) =>
      setParams((prev) => ({ ...prev, tessellation: { ...prev.tessellation, ...patch } })),
    [setParams]
  );
  const patchJunction = useCallback(
    (patch: Partial<JunctionParams>) => setParams((prev) => ({ ...prev, junction: { ...prev.junction, ...patch } })),
    [setParams]
  );
  const patchJunctionProps = useCallback(
    (patch: Partial<GeometryParams['junctionProps']>) =>
      setParams(prev => ({ ...prev, junctionProps: { ...prev.junctionProps, ...patch } })), [setParams]
  );
  const patchRoadCurbs = useCallback(
    (patch: Partial<GeometryParams['roadCurbs']>) =>
      setParams(prev => ({ ...prev, roadCurbs: { ...prev.roadCurbs, ...patch } })), [setParams]
  );
  const patchRoadBollards = useCallback(
    (patch: Partial<GeometryParams['roadBollards']>) =>
      setParams(prev => ({ ...prev, roadBollards: { ...prev.roadBollards, ...patch } })), [setParams]
  );
  const patchSpots = useCallback(
    (patch: Partial<SpotParams>) => setParams((prev) => ({ ...prev, spots: { ...prev.spots, ...patch } })),
    [setParams]
  );
  const setNatureEnabled = useCallback((enabled: boolean) =>
    setParams(prev => ({ ...prev, nature: { ...prev.nature, enabled } })), [setParams]);
  const patchMesh = useCallback(
    (patch: MeshParamsPatch) =>
      setParams((prev) => ({
        ...prev,
        mesh: {
          ...prev.mesh,
          ...patch,
          heights: { ...prev.mesh.heights, ...patch.heights },
          terrain: { ...prev.mesh.terrain, ...patch.terrain },
        },
      })),
    [setParams]
  );
  const setNoiseByType = useCallback(
    (noiseByType: GeometryParams['noiseByType']) => setParams((prev) => ({ ...prev, noiseByType })),
    [setParams]
  );

  const patchGarden = useCallback(
    (patch: Partial<GeometryParams['garden']>) => setParams(prev => ({ ...prev, garden: { ...prev.garden, ...patch } })), [setParams]
  );
  const resetGarden = useCallback(() => patchGarden(GEOMETRY_PARAMS.garden), [patchGarden]);

  const resetNoise = useCallback(() => setParams((prev) => ({ ...prev, noise: { ...GEOMETRY_PARAMS.noise } })), [setParams]);
  const resetTess = useCallback(
    () => setParams((prev) => ({ ...prev, tessellation: { ...GEOMETRY_PARAMS.tessellation } })),
    [setParams]
  );
  const resetJunction = useCallback(
    () => setParams((prev) => ({ ...prev, junction: { ...GEOMETRY_PARAMS.junction }, junctionProps: { ...GEOMETRY_PARAMS.junctionProps } })),
    [setParams]
  );
  const resetShapes = useCallback((group: 'general' | 'monastery') => {
    const { monastery, road } = GEOMETRY_PARAMS.shapes;
    setParams((prev) => ({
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
  }, [setParams]);
  const resetSpots = useCallback(
    () => setParams((prev) => ({ ...prev, spots: { ...GEOMETRY_PARAMS.spots } })),
    [setParams]
  );
  const resetMesh = useCallback(() => setParams((prev) => ({ ...prev, mesh: cloneGeometryParams(GEOMETRY_PARAMS).mesh })), [setParams]);
  const patchWalls = useCallback(
    (patch: WallParamsPatch) => setParams((prev) => ({ ...prev, walls: mergeWallParams(prev.walls, patch) })),
    [setParams]
  );
  const resetWalls = useCallback(() => setParams((prev) => ({ ...prev, walls: cloneGeometryParams(GEOMETRY_PARAMS).walls })), [setParams]);
  const patchTown = useCallback(
    (patch: TownParamsPatch) => setParams((prev) => ({ ...prev, town: mergeTownParams(prev.town, patch) })),
    [setParams]
  );
  const resetTown = useCallback(() => setParams((prev) => ({ ...prev, town: cloneGeometryParams(GEOMETRY_PARAMS).town })), [setParams]);

  // Файл параметров: сохранение, загрузка, откат
  const handleSaved = useCallback((saved: GeometryParams) => setSavedParams(cloneGeometryParams(saved)), []);
  const handleLoaded = useCallback((loaded: GeometryParams) => setParams(loaded), [setParams]);
  const handleRevert = useCallback(() => setParams(cloneGeometryParams(savedParams)), [savedParams, setParams]);
  const handleResetDefaults = useCallback(() => setParams(cloneGeometryParams(GEOMETRY_PARAMS)), [setParams]);

  // Пересчитываем контуры при изменении толщины включённых стен, которая задаёт
  // резерв у садов. Остальные настройки укреплений относятся к готовым бандлам.
  const tileParamsKey = useMemo(
    () => hashGeometryParams(deferredParams, 'tile'),
    [deferredParams]
  );
  // eslint-disable-next-line react-hooks/exhaustive-deps -- осознанно: идентичность держится по хэшу бандла
  const tileParams = useMemo(() => deferredParams, [tileParamsKey]);

  const actions = useMemo(
    () => ({
      patchGarden, resetGarden,
      patchShapes,
      patchNoise,
      patchTess,
      patchJunctionProps, patchJunction, patchRoadCurbs, patchRoadBollards, setNatureEnabled,
      patchSpots,
      patchMesh,
      setNoiseByType,
      resetNoise,
      resetTess,
      resetJunction,
      resetShapes,
      resetSpots,
      resetMesh,
      patchWalls,
      resetWalls,
      patchTown,
      resetTown,
      handleSaved,
      handleLoaded,
      handleRevert,
      handleResetDefaults,
    }),
    [
      patchGarden, resetGarden,
      patchShapes,
      patchNoise,
      patchTess,
      patchJunctionProps, patchJunction, patchRoadCurbs, patchRoadBollards, setNatureEnabled,
      patchSpots,
      patchMesh,
      setNoiseByType,
      resetNoise,
      resetTess,
      resetJunction,
      resetShapes,
      resetSpots,
      resetMesh,
      patchWalls,
      resetWalls,
      patchTown,
      resetTown,
      handleSaved,
      handleLoaded,
      handleRevert,
      handleResetDefaults,
    ]
  );

  return { params, error, savedParams, deferredParams, tileParams, isPending, dirty, actions };
};

export type SandboxParamsApi = ReturnType<typeof useSandboxParams>;
export type SandboxParamsActions = SandboxParamsApi['actions'];
