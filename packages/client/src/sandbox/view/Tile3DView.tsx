// packages/client/src/sandbox/view/Tile3DView.tsx
// ============================================
// 🎮 3D ВЬЮПОРТ ОДНОГО ТАЙЛА
// ============================================
// 🌟 ЧТО ИЗМЕНИЛОСЬ:
//   • Вместо 6–7 ExtrudeGeometry — один меш из geometry/tile/tileMesh.ts
//     (триангуляция earcut, стены без лишних граней, группы по фичам).
//     Тот же меш используется на 3D-доске (Board3D) — они не разойдутся.
//   • Исправлено зеркало: раньше rotateX(-π/2) отправлял y формы в −z,
//     и тайл был перевёрнут по оси север-юг относительно 2D.
//     Теперь (x, y) → (x, высота, y): юг = низ экрана, как в SVG.
//   • Предпросмотр синхронно меняет покрытие и кладку дороги на этом тайле.
//   • Природные пропсы получают споты из аудита и высоту из того же меша поля.
//   • Рельеф полей (mesh.terrain): поля тайла строятся тем же путём, что и на доске —
//     общим мешем региона (здесь регион из одного тайла в клетке 0,0). Шум мировой,
//     поэтому одиночный тайл выглядит как кусок той же местности, что и на доске.
// ============================================
import { TileShields } from '@/renderer3d/props/shield/ShieldsLayer3D';
import { useShieldResources } from '@/renderer3d/props/shield/ShieldModel';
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
import { tileTerrainFlatten } from '@/geometry/terrain/terrainFlatten';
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
  const shields = useShieldResources();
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
      flatten: tileTerrainFlatten(result, params),
    }] : null;
    return { bundle, roads, roadSegments: bundle.roadCurbs,
      terrain: { tiles, regions: tiles ? buildFieldRegionMeshes(tiles, params) : [] } };
  }, [result, features, meshParams, seed, roadWidth, roadCurbs, spots]);
  const model = useRoadBollard(roadPreview.completed && roadPreview.render.bollards && roadPreview.bollards.enabled && roadPreview.colors.length > 0);
  const roadRender = roadPreview.render;
  const playbacks = useMemo(() => roadPreview.completed && roadRender.enabled ? roads.map(road => ({
    ...road, wave: roadRender.wave ? getWave(road.segments, ROAD_PREVIEW_ANIMATION, roadRender) : undefined,
  })) : [], [roads, roadPreview.completed, roadRender]);
  const roadStates = useMemo(() => roadSurfaceStates(playbacks), [playbacks]);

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
          roadSegments={roadSegments} roadStates={roadStates} showRoadDetails={roadRender.enabled} />
        <TileShields features={features} meshParams={bundle.meshParams} resources={shields} />
        <TileNatureProps bundle={bundle} seed={natureSeed} params={natureParams} terrain={terrain} wireframe={wireframe} />
        {playbacks.map(({ id, segments, wave }) =>
          <RoadRegion3D key={id} segments={segments} colors={roadPreview.colors} bollards={roadPreview.bollards}
            params={roadPreview.render} model={model} wireframe={wireframe}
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
