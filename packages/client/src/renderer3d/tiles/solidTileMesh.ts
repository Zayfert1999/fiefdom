/** Сплошной меш для превью и анимации падения с исходным декором перекрёстков. */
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
  }, { fields: bundle.geometry.monastery && bundle.fieldsOmitted ? 'terrain' : 'flat' });
  const mesh = bundle.mesh.plazaCurbs ? { ...solid, plazaCurbs: bundle.mesh.plazaCurbs } : solid;
  solidMeshes.set(bundle, mesh);
  return mesh;
}
