/** Детальный вид тайла в песочнице использует игровые меши, пропсы и щиты. */
// Используется тот же меш, что и на доске. Преобразование (x, y) → (x, высота, y)
// сохраняет ориентацию относительно SVG. Рельеф строится как регион из одного тайла
// с мировым шумом; высота пропсов берётся из того же меша поля.
import { TileShields } from '@/renderer3d/props/shield/ShieldsLayer3D';
import { memo, useMemo } from 'react';
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import { BoardCanvas } from '@/renderer3d/board/BoardCanvas';
import { OrbitControls } from '@react-three/drei';
import type { TileGeometryResult } from '@/geometry/index.ts';
import {
  buildTileBundle,
  collectFieldPolygons,
  type MeshParams,
} from '@/geometry/tile/tileMesh';
import { tileTerrainFlattenAreas } from '@/geometry/terrain/terrainFlatten';
import { buildFieldRegionMeshes } from '@/geometry/terrain/fieldRegions';
import { TileInstances, TileMeshObject } from '@/renderer3d/tiles/TileMeshObjects';
import type { TileFeature } from '@fiefdom/shared/game/types';
import type { RoadCurbParams } from '@/geometry/tile/roads/curbParams';
import { RoadRegion3D, useRoadBollard } from '@/renderer3d/roads/CompletedRoadsLayer3D';
import type { RoadPreview } from '../params/controls/RoadControls';
import { getWave, roadSurfaceStates } from '@/renderer3d/roads/roadPlayback';
import { TileNatureProps } from '@/renderer3d/tiles/NatureProps';
import type { GeometryParams } from '@/geometry/config/geometryParams';
import type { FeatureSpot } from '@/geometry/tile/spots';
import { ContactShadowSamples } from './ContactShadowSamples';

const ROAD_PREVIEW_ANIMATION = { source: '0,0', replay: 0 };
const SINGLE_TILE = [{ key: '0,0', col: 0, row: 0, rotation: 0 }];

interface Tile3DViewProps {
  natureParams: GeometryParams;
  natureSeed: string;
  spots: ReadonlyMap<string, FeatureSpot>;
  result: TileGeometryResult;
  size: number;
  /** Фичи тайла, которым принадлежат поверхности. */
  features: readonly TileFeature[];
  meshParams: MeshParams;
  wireframe?: boolean;
  seed: string;
  roadWidth: number;
  roadCurbs: RoadCurbParams;
  roadPreview: RoadPreview;
}

export const Tile3DView = memo(({
  result, size, features, meshParams, wireframe = false, seed, roadWidth, roadCurbs, roadPreview,
  natureParams, natureSeed, spots,
}: Tile3DViewProps) => {
  const { bundle, terrain, roads, roadSegments } = useMemo(() => {
    // Одиночный тайл показываем сплошным блоком: стены по периметру нужны,
    // иначе при взгляде сбоку видно «пустоту» под поверхностями
    const params = { ...meshParams, boundaryWalls: true };
    const terrainOn = params.terrain.enabled && params.terrain.amplitude > 0;

    const location = { col: 0, row: 0, rotation: 0 };
    const bundle = buildTileBundle({ tileId: 'sandbox', geometrySeed: seed, geometry: result, features, spots }, params,
      { width: roadWidth, curbs: roadCurbs });
    const roads = features.flatMap(({ id, ports }) => {
      const segment = bundle.roadCurbs?.get(id);
      return segment ? [{ id, segments: [{ tileKey: '0,0', featureId: id, ...location, ports, segment }] }] : [];
    });
    const tiles = terrainOn ? [{
      key: '0,0', ...location, tileId: 'sandbox', fields: collectFieldPolygons(result),
      flattenAreas: tileTerrainFlattenAreas(result, params),
    }] : null;
    return { bundle, roads, roadSegments: bundle.roadCurbs,
      terrain: { tiles, regions: tiles ? buildFieldRegionMeshes(tiles, params) : [] } };
  }, [result, features, meshParams, seed, roadWidth, roadCurbs, spots]);
  const model = useRoadBollard(roadPreview.completed && roadCurbs.enabled && roadPreview.bollards.enabled && roadPreview.colors.length > 0);
  const roadRender = roadPreview.render;
  const playbacks = useMemo(() => roadPreview.completed ? roads.map(road => ({
    ...road, wave: roadRender.wave ? getWave(road.segments, ROAD_PREVIEW_ANIMATION, roadRender) : undefined,
  })) : [], [roads, roadPreview.completed, roadRender]);
  const roadStates = useMemo(() => roadSurfaceStates(playbacks, roadRender.wave), [playbacks, roadRender.wave]);

  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: 8,
        overflow: 'hidden',
      }}
    >
      <BoardCanvas
        camera={{
          position: [0, 120, 120],
          fov: 45,
          near: 0.1,
          far: 1000,
        }}
        shadowBounds={{ width: TILE_SIZE, depth: TILE_SIZE }}
      >
        <TileInstances mesh={bundle.mesh} placements={SINGLE_TILE} wireframe={wireframe}
          roadSegments={roadSegments} roadStates={roadStates} />
        <TileShields features={features} meshParams={bundle.meshParams} />
        <TileNatureProps bundle={bundle} seed={natureSeed} params={natureParams} terrain={terrain} wireframe={wireframe} />
        <ContactShadowSamples bundle={bundle} terrain={terrain} tile={SINGLE_TILE[0]} features={features} />
        {playbacks.map(({ id, segments, wave }) =>
          <RoadRegion3D key={id} segments={segments} colors={roadPreview.colors} bollards={roadPreview.bollards}
            model={model} wireframe={wireframe}
            wave={wave} />)}
        {terrain.regions.map((region) => (
          <TileMeshObject key={region.signature} mesh={region.mesh} wireframe={wireframe} />
        ))}

        {/* Управление камерой */}
        <OrbitControls
          makeDefault
          minDistance={30}
          maxDistance={250}
          maxPolarAngle={Math.PI / 2.1}
          enableDamping
          dampingFactor={0.05}
        />
      </BoardCanvas>
    </div>
  );
});

Tile3DView.displayName = 'Tile3DView';
