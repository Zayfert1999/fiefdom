// packages/client/src/sandbox/view/Tile3DView.tsx
// ============================================
// 🎮 3D ВЬЮПОРТ ОДНОГО ТАЙЛА
// ============================================
// 🌟 ЧТО ИЗМЕНИЛОСЬ:
//   • Вместо 6–7 ExtrudeGeometry — один меш из core/geometry/tileMesh.ts
//     (триангуляция earcut, стены без лишних граней, группы по фичам).
//     Тот же меш используется на 3D-доске (Board3D) — они не разойдутся.
//   • Исправлено зеркало: раньше rotateX(-π/2) отправлял y формы в −z,
//     и тайл был перевёрнут по оси север-юг относительно 2D.
//     Теперь (x, y) → (x, высота, y): юг = низ экрана, как в SVG.
//   • Рельеф полей (mesh.terrain): поля тайла строятся тем же путём, что и на доске —
//     общим мешем региона (здесь регион из одного тайла в клетке 0,0). Шум мировой,
//     поэтому одиночный тайл выглядит как кусок той же местности, что и на доске.
// ============================================
import { memo, useMemo } from 'react';
import { TILE_SIZE } from '@fiefdom/shared/core/constants';
import { BoardCanvas } from '@/renderer3d/BoardCanvas';
import { OrbitControls } from '@react-three/drei';
import type { TileGeometryResult } from '@/core/geometry';
import {
  buildTileMesh,
  collectFieldPolygons,
  resolveMeshParams,
  type MeshFeature,
  type MeshParamsInput,
} from '@/core/geometry/tileMesh';
import { createMonasteryGround } from '@/core/geometry/monasteryGround';
import { buildFieldRegionMeshes } from '@/core/geometry/fieldRegions';
import { TileMeshObject } from '@/components/TileMeshObjects';

interface Tile3DViewProps {
  result: TileGeometryResult;
  size: number;
  /** Фичи тайла (нужны, чтобы отличить монастырь от города) */
  features?: readonly MeshFeature[];
  meshParams?: MeshParamsInput;
  wireframe?: boolean;
}

export const Tile3DView = memo(({ result, size, features, meshParams, wireframe = false }: Tile3DViewProps) => {
  const { mesh, regions } = useMemo(() => {
    // Запасной вариант без features: монастырь определяем по id, как раньше
    const meshFeatures: readonly MeshFeature[] =
      features ??
      Array.from(result.tessellation.areas.keys()).map((id) => ({
        id,
        type: id.includes('monastery') ? ('monastery' as const) : ('city' as const),
      }));
    // Одиночный тайл показываем сплошным блоком: стены по периметру нужны,
    // иначе при взгляде сбоку видно «пустоту» под поверхностями
    const params: MeshParamsInput = { ...meshParams, boundaryWalls: true };
    const resolved = resolveMeshParams(params);
    const terrainOn = resolved.terrain.enabled && resolved.terrain.amplitude > 0;

    const location = { col: 0, row: 0, rotation: 0 };
    const mesh = buildTileMesh(result, meshFeatures, params, { fields: terrainOn ? 'none' : 'flat', location });
    return {
      mesh,
      regions: terrainOn
        ? buildFieldRegionMeshes(
            [{
              key: '0,0', ...location, tileId: 'sandbox', fields: collectFieldPolygons(result),
              monasteryGround: createMonasteryGround(result, resolved, location),
            }],
            params
          )
        : [],
    };
  }, [result, features, meshParams]);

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
        <TileMeshObject mesh={mesh} wireframe={wireframe} />
        {regions.map((region) => (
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
