/** Ставит природные пропсы на рельеф и собирает один инстансированный меш на модель сцены. */
import { memo, useLayoutEffect, useMemo, useRef } from 'react';
import { useShadowCaster, useShadowInvalidation } from '../lighting/shadowInvalidation';
import { writeShadowInstanceMatrix } from '../lighting/shadowInstanceMatrix';
import { Matrix4, InstancedMesh, Object3D } from 'three';
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import { GEOMETRY_PARAMS } from '@/geometry/config/loadedGeometryParams';
import type { GeometryParams } from '@/geometry/config/geometryParams';
import { placeNature } from '@/geometry/tile/naturePlacement';
import { sampleMeshHeight, tileYaw, type TileBundle, type TileMeshData } from '@/geometry/tile/tileMesh';
import { localToWorld } from '../board/boardMath';
import { useSurfaceMaterial } from '../materials/surfaceMaterials';
import { fieldSurfaceY, type BoardFieldTerrain } from '../terrain/fieldTerrain';
import { decorRadius, modelFootprintRadius } from '@/geometry/tile/decorBounds';
import { getTileModel, hasTileModel, useTileDecorReady, natureModels } from './tileModelRegistry';

type NatureModels = typeof natureModels;
type Name = { [K in keyof NatureModels]: keyof NatureModels[K] }[keyof NatureModels];
const noRaycast = () => undefined;

function footprint(name: Parameters<typeof getTileModel>[0]): number {
  return modelFootprintRadius(getTileModel(name).metadata.bounds);
}

const model = (name: Name) => ({ name, radius: footprint(name) });
let catalog: ReturnType<typeof makeCatalog> | undefined;
function makeCatalog() {
  const footprints = <K extends keyof NatureModels>(category: K) =>
    (Object.keys(natureModels[category]) as Name[]).filter(hasTileModel).map(model);
  return {
    trees: footprints('trees'),
    bushes: footprints('bushes'),
    rocks: footprints('rocks'),
  };
}

const junction = (site: NonNullable<TileBundle['geometry']['junctionProps']>[number]) =>
  hasTileModel(site.kind) ? decorRadius(site.kind, site.worldScale) : 0;

interface NatureTile {
  readonly bundle: TileBundle;
  readonly col: number;
  readonly row: number;
  readonly rotation: number;
  readonly seed?: string;
}

interface Props {
  tiles: readonly NatureTile[];
  params?: GeometryParams;
  terrain?: BoardFieldTerrain;
  /** Для превью, которое целиком лежит внутри движущейся группы. */
  solidMesh?: TileMeshData;
  wireframe?: boolean;
}

const placementsByBundle = new WeakMap<TileBundle, WeakMap<GeometryParams,
  Map<string | undefined, ReturnType<typeof placeNature<ReturnType<typeof model>>>>>>();

function cachedSites(bundle: TileBundle, params: GeometryParams, seed?: string) {
  let byParams = placementsByBundle.get(bundle);
  if (!byParams) placementsByBundle.set(bundle, byParams = new WeakMap());
  let bySeed = byParams.get(params);
  if (!bySeed) byParams.set(params, bySeed = new Map());
  let sites = bySeed.get(seed);
  if (!sites) {
    sites = placeNature(bundle, params, catalog ??= makeCatalog(), seed, junction);
    bySeed.set(seed, sites);
  }
  return sites;
}

function Batch({ name, matrices, material }: {
  name: Name;
  matrices: readonly Matrix4[];
  material: ReturnType<typeof useSurfaceMaterial>;
}) {
  const ref = useRef<InstancedMesh>(null);
  const { geometry } = getTileModel(name);
  const invalidate = useShadowInvalidation();
  useShadowCaster(geometry, matrices.length, material.wireframe);
  useLayoutEffect(() => {
    const batch = ref.current;
    if (!batch) return;
    let changed = false;
    matrices.forEach((matrix, index) => {
      changed = writeShadowInstanceMatrix(batch, index, matrix) || changed;
    });
    if (!changed && batch.boundingSphere) return;
    batch.instanceMatrix.needsUpdate = true;
    batch.computeBoundingSphere();
    if (changed) invalidate?.('geometry');
  }, [matrices, geometry, invalidate]);
  return <instancedMesh ref={ref} name={`nature:${name}`} args={[geometry, undefined, matrices.length]} material={material}
    raycast={noRaycast} castShadow receiveShadow />;
}

export const NatureProps = memo(({ tiles, params = GEOMETRY_PARAMS, terrain, solidMesh, wireframe }: Props) => {
  const material = useSurfaceMaterial('structure', wireframe);
  const ready = useTileDecorReady();
  const groups = useMemo(() => {
    const batches = new Map<Name, Matrix4[]>();
    if (!ready || !params.nature.enabled) return batches;
    const transform = new Object3D();
    for (const { bundle, col, row, rotation, seed } of tiles) {
      const { baseHeight, heights } = bundle.meshParams;
      for (const site of cachedSites(bundle, params, seed)) {
        const { x, z } = localToWorld(col, row, rotation, { x: site.x, y: site.z });
        const y = (terrain && fieldSurfaceY(terrain, x, z)) ??
          (solidMesh && sampleMeshHeight(solidMesh, site.x, site.z)) ?? baseHeight + heights.field;
        // Сохраняем долю погружения плоской опоры при изменении масштаба модели.
        const sink = (site.category === 'trees' ? 0.3 : 0.65) * site.scale / TILE_SIZE;
        transform.position.set(x, y - sink, z);
        transform.rotation.y = site.yaw + tileYaw(rotation);
        transform.scale.setScalar(site.scale);
        transform.updateMatrix();
        const instances = batches.get(site.model.name);
        if (instances) instances.push(transform.matrix.clone());
        else batches.set(site.model.name, [transform.matrix.clone()]);
      }
    }
    return batches;
  }, [ready, tiles, params, terrain, solidMesh]);
  return <>{[...groups].map(([name, matrices]) =>
    <Batch key={name} name={name} matrices={matrices} material={material} />)}</>;
});
NatureProps.displayName = 'NatureProps';

export function TileNatureProps({ bundle, seed, ...props }: Omit<Props, 'tiles'> & { bundle: TileBundle; seed?: string }) {
  const tiles = useMemo(() => [{ bundle, seed, col: 0, row: 0, rotation: 0 }], [bundle, seed]);
  return <NatureProps {...props} tiles={tiles} />;
}
