/** Меши поверхностей тайлов и регионов, модели и атрибуты дорожного покрытия. */
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import { memo, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import { useFrame } from '@react-three/fiber';
import { useShadowCaster } from '../lighting/shadowInvalidation';
import { findMeshGroup, tileYaw, type MeshGroup, type TileMeshData } from '@/geometry/tile/tileMesh';
import type { FieldRegionMesh } from '@/geometry/terrain/fieldRegions';
import { getSurfaceAttributes } from '@/renderer3d/materials/surfaceAttributes';
import { TileModels } from '@/renderer3d/tiles/TileModels';
import { useSurfaceMaterial } from '@/renderer3d/materials/surfaceMaterials';
import { encodeRoadState, getRoadVertexData, ROAD_SLOTS } from '@/renderer3d/materials/roadSurface';
import type { RoadCurbSegment } from '@/geometry/tile/roads/roadCurbs';
import type { RoadSurfaceStates, Wave } from '@/renderer3d/roads/roadPlayback';

export { TILE_SIZE };

/** Где и как стоит тайл на доске */
export interface TilePlacement {
  /** Уникальный ключ клетки */
  readonly key: string;
  readonly col: number;
  readonly row: number;
  /** Поворот по часовой стрелке (как в 2D/SVG), градусы */
  readonly rotation: number;
}

/** Результат наведения на инстанс */
export interface InstanceHit {
  readonly placement: TilePlacement;
  /** Фича под курсором (по индексу треугольника) */
  readonly group: MeshGroup | null;
}

// 📐 ГЕОМЕТРИЯ
export function useMeshGeometry(mesh: TileMeshData, roads?: { coordinates: Float32Array; instances?: number }): THREE.BufferGeometry {
  const geometry = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(mesh.normals, 3));
    const paint = new THREE.InterleavedBuffer(getSurfaceAttributes(mesh), 5);
    g.setAttribute('aPaintColor', new THREE.InterleavedBufferAttribute(paint, 3, 0));
    g.setAttribute('aPaintSurface', new THREE.InterleavedBufferAttribute(paint, 2, 3));
    if (mesh.fieldShade) g.setAttribute('aFieldShade', new THREE.Uint8BufferAttribute(mesh.fieldShade, 3, true));
    g.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
    if (roads) {
      g.setAttribute('aRoadCoord', new THREE.BufferAttribute(roads.coordinates, 2));
      if (roads.instances === undefined) {
        g.setAttribute('aRoadState', new THREE.BufferAttribute(new Float32Array(mesh.positions.length / 3 * 4), 4)
          .setUsage(THREE.DynamicDrawUsage));
      } else for (let slot = 0; slot < ROAD_SLOTS; slot++) {
        g.setAttribute(`aRoadState${slot}`, new THREE.InstancedBufferAttribute(new Float32Array(roads.instances * 4), 4)
          .setUsage(THREE.DynamicDrawUsage));
      }
    }
    g.computeBoundingSphere();
    return g;
  }, [mesh, roads]);


  // dispose только освобождает GPU-буферы; при повторном использовании three загрузит их снова
  useEffect(() => () => geometry.dispose(), [geometry]);
  return geometry;
}

// 🧊 ОДИН ТАЙЛ
interface TileMeshObjectProps {
  name?: string;
  placement?: TilePlacement;
  roadSegments?: ReadonlyMap<string, RoadCurbSegment>;
  roadStates?: RoadSurfaceStates;
  onClick?: (hit: InstanceHit, event: ThreeEvent<MouseEvent>) => void;
  mesh: TileMeshData;
  wireframe?: boolean;
}

const noRaycast: THREE.Object3D['raycast'] = () => undefined;

function JunctionCurbs({ mesh, wireframe, placements }: {
  mesh: TileMeshData; wireframe: boolean; placements?: readonly TilePlacement[];
}) {
  const geometry = useMeshGeometry(mesh);
  const material = useSurfaceMaterial('structure', wireframe);
  const ref = useRef<THREE.InstancedMesh>(null);
  useShadowCaster(geometry, placements, wireframe);
  useLayoutEffect(() => {
    const object = ref.current;
    if (!object || !placements) return;
    updateTileMatrices(object, placements);
  }, [placements, geometry]);
  return placements
    ? <instancedMesh name="junction-curbs" ref={ref} args={[geometry, undefined, placements.length]} material={material}
        castShadow receiveShadow raycast={noRaycast} />
    : <mesh name="junction-curbs" geometry={geometry} material={material} castShadow receiveShadow raycast={noRaycast} />;
}

export const TileMeshObject = memo(({
  mesh, wireframe = false, name, placement, roadSegments, roadStates, onClick,
}: TileMeshObjectProps) => {
  const roadData = useMemo(() => getRoadVertexData(mesh, roadSegments), [mesh, roadSegments]);
  const geometry = useMeshGeometry(mesh, roadData);
  useShadowCaster(geometry, placement?.col, placement?.row, placement?.rotation, wireframe);
  const material = useSurfaceMaterial(mesh.fieldShade
    ? (roadData ? 'roadFieldTerrain' : 'fieldTerrain') : (roadData ? 'roadTerrain' : 'terrain'), wireframe);
  const roadVertices = useMemo(() => {
    if (!roadData) return [];
    const vertices = roadData.slots.map(() => [] as number[]);
    for (let vertex = 0; vertex < roadData.coordinates.length / 2; vertex++) {
      vertices[roadData.coordinates[vertex * 2] - 1]?.push(vertex);
    }
    return vertices;
  }, [roadData]);
  const states = useMemo(() => roadData?.slots.map(slot => roadStates?.get(`${placement?.key}:${slot}`)) ?? [],
    [placement?.key, roadData, roadStates]);
  const attribute = geometry.getAttribute('aRoadState') as THREE.BufferAttribute | undefined;
  const active = useMemo(() => states.flatMap((state, index) =>
    attribute && state && state !== 'complete' ? [{ attribute, vertices: roadVertices[index], wave: state.wave }] : []),
  [attribute, roadVertices, states]);
  useLayoutEffect(() => {
    if (!attribute) return;
    // Вне дорог время равно -1, а каждой дорожной вершине принадлежит её сегмент.
    for (let vertex = 0; vertex < attribute.count; vertex++) attribute.setW(vertex, -1);
    roadVertices.forEach((vertices, slot) => {
      const encoded = encodeRoadState(states[slot]);
      for (const vertex of vertices) attribute.setXYZW(vertex, ...encoded);
    });
    attribute.needsUpdate = true;
  }, [attribute, roadVertices, states]);

  const visual = <>
    <mesh name={name} geometry={geometry} material={material} castShadow receiveShadow
      onClick={placement && onClick ? event => onClick({
        placement, group: event.faceIndex == null ? null : findMeshGroup(mesh, event.faceIndex),
      }, event) : undefined} />
    <TileModels mesh={mesh} wireframe={wireframe}
      onClick={placement && onClick ? (hit, event) => onClick({ ...hit, placement }, event) : undefined} />
    {mesh.junctionCurbs && <JunctionCurbs mesh={mesh.junctionCurbs} wireframe={wireframe} />}
    {active.length > 0 && <RoadSurfaceFrame active={active} />}
  </>;
  return placement
    ? <group position={[placement.col * TILE_SIZE, 0, placement.row * TILE_SIZE]}
        rotation={[0, tileYaw(placement.rotation), 0]}>{visual}</group>
    : visual;
});
TileMeshObject.displayName = 'TileMeshObject';

// 🧱 ИНСТАНСЫ ОДНОГО ТАЙЛА
interface TileInstancesProps {
  mesh: TileMeshData;
  placements: readonly TilePlacement[];
  wireframe?: boolean;
  roadSegments?: ReadonlyMap<string, RoadCurbSegment>;
  roadStates?: RoadSurfaceStates;
  onHover?: (hit: InstanceHit | null) => void;
  /** Клик по тайлу. Обработчик сам решает, останавливать ли всплытие (event.stopPropagation()) */
  onClick?: (hit: InstanceHit, event: ThreeEvent<MouseEvent>) => void;
}

function updateTileMatrices(instanced: THREE.InstancedMesh, placements: readonly TilePlacement[]): void {
  const dummy = new THREE.Object3D();
  placements.forEach((placement, index) => {
    dummy.position.set(placement.col * TILE_SIZE, 0, placement.row * TILE_SIZE);
    dummy.rotation.set(0, tileYaw(placement.rotation), 0);
    dummy.updateMatrix();
    instanced.setMatrixAt(index, dummy.matrix);
  });
  instanced.instanceMatrix.needsUpdate = true;
  instanced.computeBoundingSphere();
}

function RoadSurfaceFrame({ active }: {
  active: readonly { attribute: THREE.BufferAttribute; vertices: readonly number[]; wave: Wave }[];
}) {
  useFrame(({ clock }, delta) => {
    for (const { attribute, vertices, wave } of active) {
      const previous = attribute.getW(vertices[0]);
      if (previous === -2) continue;
      const time = wave.elapsedAt(clock.elapsedTime, delta);
      const elapsed = time >= wave.end ? -2 : Math.fround(time / wave.rise);
      if (previous === elapsed) continue;
      for (const vertex of vertices) attribute.setW(vertex, elapsed);
      attribute.needsUpdate = true;
    }
  });
  return null;
}

export const TileInstances = memo(({ mesh, placements, wireframe = false, onHover, onClick, roadSegments, roadStates }: TileInstancesProps) => {
  const roadData = useMemo(() => getRoadVertexData(mesh, roadSegments), [mesh, roadSegments]);
  const instanceRoadData = useMemo(() => roadData && { coordinates: roadData.coordinates, instances: placements.length },
    [roadData, placements.length]);
  const geometry = useMeshGeometry(mesh, instanceRoadData);
  useShadowCaster(geometry, placements, wireframe);
  const material = useSurfaceMaterial(mesh.fieldShade
    ? (roadData ? 'roadFieldTerrain' : 'fieldTerrain') : (roadData ? 'roadTerrain' : 'terrain'), wireframe);
  const ref = useRef<THREE.InstancedMesh>(null);

  const attributes = useMemo(() => Object.values(geometry.attributes).filter(
    (attribute): attribute is THREE.InstancedBufferAttribute => attribute instanceof THREE.InstancedBufferAttribute), [geometry]);
  const states = useMemo(() => attributes.map((_, slot) => placements.map(({ key }) =>
    roadStates?.get(`${key}:${roadData?.slots[slot]}`))), [attributes, placements, roadData, roadStates]);
  const active = useMemo(() => states.flatMap((rows, slot) => rows.flatMap((state, index) =>
    state && state !== 'complete' ? [{ attribute: attributes[slot], vertices: [index], wave: state.wave }] : [])), [attributes, states]);
  useLayoutEffect(() => {
    attributes.forEach((attribute, slot) => {
      states[slot].forEach((state, index) => attribute.setXYZW(index, ...encodeRoadState(state)));
      attribute.clearUpdateRanges();
      attribute.needsUpdate = true;
    });
  }, [attributes, states]);

  useLayoutEffect(() => {
    const instanced = ref.current;
    if (!instanced) return;

    updateTileMatrices(instanced, placements);
  }, [placements, geometry]);

  const handleMove = (event: ThreeEvent<PointerEvent>): void => {
    if (!onHover) return;
    event.stopPropagation();

    const placement = event.instanceId === undefined ? undefined : placements[event.instanceId];
    if (!placement) return;

    onHover({
      placement,
      group: event.faceIndex == null ? null : findMeshGroup(mesh, event.faceIndex),
    });
  };

  const handleClick = (event: ThreeEvent<MouseEvent>): void => {
    if (!onClick) return;

    const placement = event.instanceId === undefined ? undefined : placements[event.instanceId];
    if (!placement) return;

    onClick(
      {
        placement,
        group: event.faceIndex == null ? null : findMeshGroup(mesh, event.faceIndex),
      },
      event
    );
  };

  return (
    <>
      <instancedMesh
        ref={ref}
        args={[geometry, undefined, placements.length]}
        material={material}
        castShadow
        receiveShadow
        frustumCulled={false}
        onPointerMove={onHover ? handleMove : undefined}
        onPointerOut={onHover ? () => onHover(null) : undefined}
        onClick={onClick ? handleClick : undefined}
      />
      <TileModels mesh={mesh} placements={placements} wireframe={wireframe} onHover={onHover} onClick={onClick} />
      {active.length > 0 && <RoadSurfaceFrame active={active} />}
      {mesh.junctionCurbs && <JunctionCurbs mesh={mesh.junctionCurbs} placements={placements} wireframe={wireframe} />}
    </>
  );
});
TileInstances.displayName = 'TileInstances';

// 🌿 МЕШ РЕГИОНА ПОЛЕЙ
/** Наведение на регион: сам регион и точка в координатах сцены (до сдвига на центр доски) */
export interface RegionHit {
  readonly region: FieldRegionMesh;
  readonly x: number;
  readonly z: number;
}

interface RegionMeshObjectProps {
  region: FieldRegionMesh;
  wireframe?: boolean;
  onHover?: (hit: RegionHit | null) => void;
}

/**
 * Один регион полей одним мешем. Вершины уже в мировых координатах доски,
 * поэтому позиция и поворот не нужны — объект кладётся в ту же группу, что и тайлы.
 */
export const RegionMeshObject = memo(({ region, wireframe = false, onHover }: RegionMeshObjectProps) => {
  const geometry = useMeshGeometry(region.mesh);
  useShadowCaster(geometry, wireframe);
  const material = useSurfaceMaterial(region.mesh.fieldShade ? 'fieldTerrain' : 'terrain', wireframe);

  const handleMove = (event: ThreeEvent<PointerEvent>): void => {
    if (!onHover) return;
    event.stopPropagation();
    onHover({ region, x: event.point.x, z: event.point.z });
  };

  return (
    <mesh
      geometry={geometry}
      material={material}
      castShadow
      receiveShadow
      frustumCulled={false}
      onPointerMove={handleMove}
      onPointerOut={() => onHover?.(null)}
    />
  );
});
RegionMeshObject.displayName = 'RegionMeshObject';