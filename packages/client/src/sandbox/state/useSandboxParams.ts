// packages/client/src/sandbox/state/useSandboxParams.ts
// ============================================
// 🎛 СОСТОЯНИЕ ПАРАМЕТРОВ ПЕСОЧНИЦЫ
// ============================================
// Хранит GeometryParams, включая природные пропсы и дорожную кладку, копию «как в файле»
// для индикации несохранённых изменений, общие и индивидуальные профили шума.
// Раздел площадей управляет и размерами дорожных декораций.
// Вьюхи и панели получают значения и `actions`, сами состояние не держат.
// ============================================
import { DEFAULT_JUNCTION_PROPS } from '@/geometry/tile/roads/junctionPlacement';
import { useCallback, useDeferredValue, useMemo, useState } from 'react';
import {
  NOISE_PARAMS,
  DEFAULT_TESSELLATION_PARAMS,
  DEFAULT_PLAZA_PARAMS,
  DEFAULT_SPOT_PARAMS,
  DEFAULT_SHAPE_PARAMS,
} from '@/geometry/index.ts';
import type {
  NoiseByType,
  CommonNoiseSettings,
  PlazaParams,
  ShapeParams,
  ShieldAnchor,
  SpotParams,
  TessellationParams,
} from '@/geometry/index.ts';
import { resolveMeshParams, type MeshParamsInput } from '@/geometry/tile/tileMesh';
import { mergeWallParams, resolveWallParams, type WallParamsInput } from '@/geometry/city/walls/wallParams';
import { mergeTownParams, resolveTownParams, type TownParamsInput } from '@/geometry/city/town/townParams';
import {
  DEFAULT_GEOMETRY_PARAMS,
  cloneGeometryParams,
  hashGeometryParams,
  resolveGeometryParams,
  type GeometryParams,
} from '@/geometry/config/geometryParams';
import { GEOMETRY_PARAMS } from '@/geometry/config/loadedGeometryParams';

export const useSandboxParams = () => {
  const [params, setParams] = useState<GeometryParams>(() => cloneGeometryParams(GEOMETRY_PARAMS));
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
        resolveGeometryParams({
          ...prev,
          shapes: { ...prev.shapes, [group]: { ...prev.shapes[group], ...patch } },
        })
      ),
    []
  );

  const patchNoise = useCallback(
    (patch: Partial<CommonNoiseSettings>) => setParams((prev) => ({ ...prev, noise: { ...prev.noise, ...patch } })),
    []
  );
  const patchTess = useCallback(
    (patch: Partial<TessellationParams>) =>
      setParams((prev) => ({ ...prev, tessellation: { ...prev.tessellation, ...patch } })),
    []
  );
  const patchPlaza = useCallback(
    (patch: Partial<PlazaParams>) => setParams((prev) => ({ ...prev, plaza: { ...prev.plaza, ...patch } })),
    []
  );
  const patchJunctionProps = useCallback(
    (patch: Partial<GeometryParams['junctionProps']>) =>
      setParams(prev => ({ ...prev, junctionProps: { ...prev.junctionProps, ...patch } })), []
  );
  const patchRoadCurbs = useCallback(
    (patch: Partial<GeometryParams['roadCurbs']>) =>
      setParams(prev => ({ ...prev, roadCurbs: { ...prev.roadCurbs, ...patch } })), []
  );
  const patchRoadBollards = useCallback(
    (patch: Partial<GeometryParams['roadBollards']>) =>
      setParams(prev => ({ ...prev, roadBollards: { ...prev.roadBollards, ...patch } })), []
  );
  const patchSpots = useCallback(
    (patch: Partial<SpotParams>) => setParams((prev) => ({ ...prev, spots: { ...prev.spots, ...patch } })),
    []
  );
  const setNatureEnabled = useCallback((enabled: boolean) =>
    setParams(prev => ({ ...prev, nature: { ...prev.nature, enabled } })), []);
  const patchMesh = useCallback(
    (patch: MeshParamsInput) =>
      setParams((prev) => ({
        ...prev,
        mesh: resolveMeshParams({
          ...prev.mesh,
          ...patch,
          heights: { ...prev.mesh.heights, ...patch.heights },
        }),
      })),
    []
  );
  const setNoiseByType = useCallback(
    (next: NoiseByType) => setParams((prev) => resolveGeometryParams({ ...prev, noiseByType: next })),
    []
  );

  const resetNoise = useCallback(() => setParams((prev) => ({ ...prev, noise: { ...NOISE_PARAMS } })), []);
  const resetTess = useCallback(
    () => setParams((prev) => ({ ...prev, tessellation: { ...DEFAULT_TESSELLATION_PARAMS } })),
    []
  );
  const resetPlaza = useCallback(
    () => setParams((prev) => ({ ...prev, plaza: { ...DEFAULT_PLAZA_PARAMS }, junctionProps: { ...DEFAULT_JUNCTION_PROPS } })),
    []
  );
  const resetShapes = useCallback((group: 'general' | 'monastery') => {
    const { city, monastery, road } = DEFAULT_SHAPE_PARAMS;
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
            city: { ...city },
            road: {
              ...road,
              entranceWidthRatio: prev.shapes.road.entranceWidthRatio,
              entranceTaperLength: prev.shapes.road.entranceTaperLength,
            },
          },
    }));
  }, []);
  const resetSpots = useCallback(
    () => setParams((prev) => ({ ...prev, spots: { ...DEFAULT_SPOT_PARAMS } })),
    []
  );
  const resetMesh = useCallback(() => setParams((prev) => ({ ...prev, mesh: resolveMeshParams() })), []);
  const patchWalls = useCallback(
    (patch: WallParamsInput) => setParams((prev) => ({ ...prev, walls: mergeWallParams(prev.walls, patch) })),
    []
  );
  const resetWalls = useCallback(() => setParams((prev) => ({ ...prev, walls: resolveWallParams() })), []);
  const patchTown = useCallback(
    (patch: TownParamsInput) => setParams((prev) => ({ ...prev, town: mergeTownParams(prev.town, patch) })),
    []
  );
  const resetTown = useCallback(() => setParams((prev) => ({ ...prev, town: resolveTownParams() })), []);

  // Файл параметров: сохранение, загрузка, откат
  const handleSaved = useCallback((saved: GeometryParams) => setSavedParams(cloneGeometryParams(saved)), []);
  const handleLoaded = useCallback((loaded: GeometryParams) => setParams(loaded), []);
  const handleRevert = useCallback(() => setParams(cloneGeometryParams(savedParams)), [savedParams]);
  const handleResetDefaults = useCallback(() => setParams(cloneGeometryParams(DEFAULT_GEOMETRY_PARAMS)), []);

  // 📌 Настройки конкретного тайла (по id)

  /** Закрепляет seed за тайлом */
  const pinSeed = useCallback(
    (tileId: string, seed: string) =>
      setParams((prev) =>
        resolveGeometryParams({
          ...prev,
          tiles: { ...prev.tiles, [tileId]: { ...prev.tiles[tileId], seed } },
        })
      ),
    []
  );

  /** Снимает закрепление seed, сохраняя остальные настройки тайла */
  const clearPin = useCallback(
    (tileId: string) =>
      setParams((prev) => {
        const current = prev.tiles[tileId];
        if (!current) return prev;
        const tiles = { ...prev.tiles };
        tiles[tileId] = { ...current, seed: undefined };
        return resolveGeometryParams({ ...prev, tiles });
      }),
    []
  );

  /** Задаёт (или снимает) привязку щита */
  const setShieldAnchor = useCallback(
    (tileId: string, anchor: ShieldAnchor | undefined) =>
      setParams((prev) =>
        resolveGeometryParams({
          ...prev,
          tiles: { ...prev.tiles, [tileId]: { ...prev.tiles[tileId], shieldAnchor: anchor } },
        })
      ),
    []
  );

  const setTileNoiseByType = useCallback(
    (tileId: string, noiseByType: NoiseByType) =>
      setParams((prev) => resolveGeometryParams({
        ...prev,
        tiles: { ...prev.tiles, [tileId]: { ...prev.tiles[tileId], noiseByType } },
      })),
    []
  );

  // Геометрию тайлов пересчитываем только когда правится то, что на неё влияет: городские стены
  // строятся поверх готовых бандлов, и ползунок стены не должен гонять аудит всех тайлов
  const tileParamsKey = useMemo(
    () => hashGeometryParams(deferredParams, undefined, { includeWalls: false }),
    [deferredParams]
  );
  // eslint-disable-next-line react-hooks/exhaustive-deps -- осознанно: идентичность держится по хэшу без стен
  const tileParams = useMemo(() => deferredParams, [tileParamsKey]);

  const actions = useMemo(
    () => ({
      patchShapes,
      patchNoise,
      patchTess,
      patchJunctionProps, patchPlaza, patchRoadCurbs, patchRoadBollards, setNatureEnabled,
      patchSpots,
      patchMesh,
      setNoiseByType,
      resetNoise,
      resetTess,
      resetPlaza,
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
      pinSeed,
      clearPin,
      setShieldAnchor,
      setTileNoiseByType,
    }),
    [
      patchShapes,
      patchNoise,
      patchTess,
      patchJunctionProps, patchPlaza, patchRoadCurbs, patchRoadBollards, setNatureEnabled,
      patchSpots,
      patchMesh,
      setNoiseByType,
      resetNoise,
      resetTess,
      resetPlaza,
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
      pinSeed,
      clearPin,
      setShieldAnchor,
      setTileNoiseByType,
    ]
  );

  return { params, savedParams, deferredParams, tileParams, isPending, dirty, actions };
};

export type SandboxParamsApi = ReturnType<typeof useSandboxParams>;
export type SandboxParamsActions = SandboxParamsApi['actions'];
