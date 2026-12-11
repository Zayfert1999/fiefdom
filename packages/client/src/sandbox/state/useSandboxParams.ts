// packages/client/src/sandbox/state/useSandboxParams.ts
// ============================================
// 🎛 СОСТОЯНИЕ ПАРАМЕТРОВ ПЕСОЧНИЦЫ
// ============================================
// Хранит GeometryParams, включая природные пропсы и дорожную кладку, копию «как в файле»
// для индикации несохранённых изменений, общие и индивидуальные профили шума.
// Раздел площадей управляет и размерами дорожных декораций.
// Вьюхи и панели получают значения и `actions`, сами состояние не держат.
// ============================================
import { useCallback, useDeferredValue, useMemo, useState } from 'react';
import type {
  NoiseByType,
  CommonNoiseSettings,
  PlazaParams,
  ShapeParams,
  SpotParams,
  TessellationParams,
} from '@/geometry/index.ts';
import { type MeshParamsInput } from '@/geometry/tile/tileMesh';
import { mergeWallParams, type WallParamsInput } from '@/geometry/city/walls/wallParams';
import { mergeTownParams, type TownParamsInput } from '@/geometry/city/town/townParams';
import {
  cloneGeometryParams,
  hashGeometryParams,
  parseGeometryParams,
  type GeometryParams,
} from '@/geometry/config/geometryParams';
import { GEOMETRY_PARAMS } from '@/geometry/config/loadedGeometryParams';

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
  const patchPlaza = useCallback(
    (patch: Partial<PlazaParams>) => setParams((prev) => ({ ...prev, plaza: { ...prev.plaza, ...patch } })),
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
    (patch: MeshParamsInput) =>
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
    (next: NoiseByType) => setParams((prev) => ({ ...prev, noiseByType: {
      city: { ...(next.city ? prev.noiseByType.city : GEOMETRY_PARAMS.noiseByType.city), ...next.city },
      road: { ...(next.road ? prev.noiseByType.road : GEOMETRY_PARAMS.noiseByType.road), ...next.road },
    } })),
    [setParams]
  );

  const resetNoise = useCallback(() => setParams((prev) => ({ ...prev, noise: { ...GEOMETRY_PARAMS.noise } })), [setParams]);
  const resetTess = useCallback(
    () => setParams((prev) => ({ ...prev, tessellation: { ...GEOMETRY_PARAMS.tessellation } })),
    [setParams]
  );
  const resetPlaza = useCallback(
    () => setParams((prev) => ({ ...prev, plaza: { ...GEOMETRY_PARAMS.plaza }, junctionProps: { ...GEOMETRY_PARAMS.junctionProps } })),
    [setParams]
  );
  const resetShapes = useCallback((group: 'general' | 'monastery') => {
    const { city, monastery, road } = GEOMETRY_PARAMS.shapes;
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
  }, [setParams]);
  const resetSpots = useCallback(
    () => setParams((prev) => ({ ...prev, spots: { ...GEOMETRY_PARAMS.spots } })),
    [setParams]
  );
  const resetMesh = useCallback(() => setParams((prev) => ({ ...prev, mesh: cloneGeometryParams(GEOMETRY_PARAMS).mesh })), [setParams]);
  const patchWalls = useCallback(
    (patch: WallParamsInput) => setParams((prev) => ({ ...prev, walls: mergeWallParams(prev.walls, patch) })),
    [setParams]
  );
  const resetWalls = useCallback(() => setParams((prev) => ({ ...prev, walls: cloneGeometryParams(GEOMETRY_PARAMS).walls })), [setParams]);
  const patchTown = useCallback(
    (patch: TownParamsInput) => setParams((prev) => ({ ...prev, town: mergeTownParams(prev.town, patch) })),
    [setParams]
  );
  const resetTown = useCallback(() => setParams((prev) => ({ ...prev, town: cloneGeometryParams(GEOMETRY_PARAMS).town })), [setParams]);

  // Файл параметров: сохранение, загрузка, откат
  const handleSaved = useCallback((saved: GeometryParams) => setSavedParams(cloneGeometryParams(saved)), []);
  const handleLoaded = useCallback((loaded: GeometryParams) => setParams(loaded), [setParams]);
  const handleRevert = useCallback(() => setParams(cloneGeometryParams(savedParams)), [savedParams, setParams]);
  const handleResetDefaults = useCallback(() => setParams(cloneGeometryParams(GEOMETRY_PARAMS)), [setParams]);

  // 📌 Настройки конкретного тайла (по id)

  /** Закрепляет seed за тайлом */
  const pinSeed = useCallback(
    (tileId: string, seed: string) =>
      setParams((prev) =>
        ({ ...prev, tiles: { ...prev.tiles, [tileId]: { ...prev.tiles[tileId], seed: seed.trim() } } })
      ),
    [setParams]
  );

  /** Снимает закрепление seed, сохраняя остальные настройки тайла */
  const clearPin = useCallback(
    (tileId: string) =>
      setParams((prev) => {
        const current = prev.tiles[tileId];
        if (!current) return prev;
        const tiles = { ...prev.tiles };
        delete tiles[tileId];
        if (current.noise || current.noiseByType) {
          tiles[tileId] = { ...(current.noise && { noise: current.noise }), ...(current.noiseByType && { noiseByType: current.noiseByType }) };
        }
        return { ...prev, tiles };
      }),
    [setParams]
  );

  const setTileNoiseByType = useCallback(
    (tileId: string, { city, road }: NoiseByType) => setParams(prev => {
      const tiles = { ...prev.tiles };
      const current = tiles[tileId];
      const override = {
        ...(current?.seed && { seed: current.seed }), ...(current?.noise && { noise: current.noise }),
        ...((city || road) && { noiseByType: { ...(city && { city }), ...(road && { road }) } }),
      };
      if (Object.keys(override).length > 0) tiles[tileId] = override;
      else delete tiles[tileId];
      return { ...prev, tiles };
    }), [setParams],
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
      setTileNoiseByType,
    ]
  );

  return { params, error, savedParams, deferredParams, tileParams, isPending, dirty, actions };
};

export type SandboxParamsApi = ReturnType<typeof useSandboxParams>;
export type SandboxParamsActions = SandboxParamsApi['actions'];
