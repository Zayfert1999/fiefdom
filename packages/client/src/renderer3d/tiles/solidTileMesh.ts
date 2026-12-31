/** Общий сплошной меш с локальным рельефом для примерки, падения и миниатюр тайла. */
import { buildTileMesh, type TileBundle, type TileMeshData } from '@/geometry/tile/tileMesh';

const solidMeshes = new WeakMap<TileBundle, TileMeshData>();

/**
 * Меш тайла с боковыми стенами и подложкой: выглядит цельным блоком
 * при взгляде сбоку. Нужен одиночным тайлам (превью, падение) — на доске
 * стены на стыках скрыты соседями и не строятся.
 * У модели один уровень основания для всех клеток. Локальный рельеф
 * в превью тоже можно кэшировать по бандлу, без привязки к клетке.
 */
export function getSolidMesh(bundle: TileBundle): TileMeshData {
  const cached = solidMeshes.get(bundle);
  if (cached) return cached;

  const solid = buildTileMesh(bundle.geometry, bundle.features, {
    ...bundle.meshParams,
    boundaryWalls: true,
  }, { fields: bundle.fieldsOmitted ? 'terrain' : 'flat' });
  const mesh = bundle.mesh.junctionCurbs ? { ...solid, junctionCurbs: bundle.mesh.junctionCurbs } : solid;
  solidMeshes.set(bundle, mesh);
  return mesh;
}
