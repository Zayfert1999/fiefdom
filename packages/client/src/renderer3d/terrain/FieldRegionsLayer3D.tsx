// packages/client/src/renderer3d/terrain/FieldRegionsLayer3D.tsx
// ============================================
// 🌿 ПОЛЯ С РЕЛЬЕФОМ (общие меши регионов)
// ============================================
// Рисует по одному мешу на регион полей: вершины уже в мировых координатах доски,
// поэтому позиция и поворот не нужны. Кликов нет — клик по полю доходит до плоскости
// земли в GameBoard3D (она определяет клетку). Если рельеф выключен, слой пустой:
// поля тогда лежат в мешах тайлов (TilesLayer3D).
// ============================================
import { memo } from 'react';
import type { FieldRegionMesh } from '@/geometry/terrain/fieldRegions';
import { useMeshGeometry } from '@/renderer3d/tiles/TileMeshObjects';
import { useFieldTerrain } from './useFieldTerrain';
import { useSurfaceMaterial } from '../materials/surfaceMaterials';

const FieldRegionMesh3D = memo(({ region }: { region: FieldRegionMesh }) => {
  const geometry = useMeshGeometry(region.mesh);
  const material = useSurfaceMaterial('terrain');

  return <mesh geometry={geometry} material={material} castShadow receiveShadow frustumCulled={false} />;
});
FieldRegionMesh3D.displayName = 'FieldRegionMesh3D';

export const FieldRegionsLayer3D = memo(() => {
  const { regions } = useFieldTerrain();

  return (
    <>
      {regions.map((region) => (
        <FieldRegionMesh3D key={region.signature} region={region} />
      ))}
    </>
  );
});
FieldRegionsLayer3D.displayName = 'FieldRegionsLayer3D';
