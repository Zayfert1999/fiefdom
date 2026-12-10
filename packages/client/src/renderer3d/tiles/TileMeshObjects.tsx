// packages/client/src/renderer3d/tiles/TileMeshObjects.tsx
// ============================================
// 🧊 THREE-ОБЪЕКТЫ ДЛЯ МЕША ТАЙЛА
// ============================================
// • useMeshGeometry — буферы TileMeshData → THREE.BufferGeometry
// • TileMeshObject  — один тайл одним мешем
// • TileInstances   — один и тот же тайл, размноженный через InstancedMesh
//                     (поворот и позиция — в матрице инстанса;
//                     onHover/onClick получают клетку и фичу под курсором)
// • RegionMeshObject — общий меш региона полей (мировые координаты доски, без инстансинга)
// • PlazaCurbs — статическая кладка площадей в тех же координатах, без пикинга
// • Состояние покрытия хранится в буферах группы инстансов, отдельно от меша тайла
//
// Геометрия строится в geometry/tile/tileMesh.ts, здесь только обвязка.
// ============================================
import { memo, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import { useFrame } from '@react-three/fiber';
import { findMeshGroup, tileYaw, type MeshGroup, type TileMeshData } from '@/geometry/tile/tileMesh';
import type { FieldRegionMesh } from '@/geometry/terrain/fieldRegions';
import { getSurfaceAttributes } from '@/renderer3d/materials/surfaceAttributes';
import { TileModels } from '@/renderer3d/tiles/TileModels';
import { useSurfaceMaterial } from '@/renderer3d/materials/surfaceMaterials';
import { RENDER_PARAMS } from '@/renderer3d/config/renderParams';
import { encodeRoadState, getRoadVertexData, ROAD_SLOTS } from '@/renderer3d/materials/roadSurface';
import type { RoadCurbSegment } from '@/geometry/tile/roads/roadCurbs';
import type { RoadSurfaceStates, Wave } from '@/renderer3d/roads/roadPlayback';

/** Сторона тайла в мировых единицах */
export const TILE_SIZE = 100;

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

// ============================================
// 📐 ГЕОМЕТРИЯ
// ============================================
export function useMeshGeometry(mesh: TileMeshData, roads?: { coordinates: Float32Array; instances: number }): THREE.BufferGeometry {
  const geometry = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(mesh.normals, 3));
    const paint = new THREE.InterleavedBuffer(getSurfaceAttributes(mesh), 5);
    g.setAttribute('aPaintColor', new THREE.InterleavedBufferAttribute(paint, 3, 0));
    g.setAttribute('aPaintSurface', new THREE.InterleavedBufferAttribute(paint, 2, 3));
    g.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
    if (roads) {
      g.setAttribute('aRoadCoord', new THREE.BufferAttribute(roads.coordinates, 2));
      for (let slot = 0; slot < ROAD_SLOTS; slot++) {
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

// ============================================
// 🧊 ОДИН ТАЙЛ
// ============================================
interface TileMeshObjectProps {
  name?: string;
  mesh: TileMeshData;
  wireframe?: boolean;
  showRoadDetails?: boolean;
}

const noRaycast: THREE.Object3D['raycast'] = () => undefined;

function PlazaCurbs({ mesh, wireframe, placements }: {
  mesh: TileMeshData; wireframe: boolean; placements?: readonly TilePlacement[];
}) {
  const geometry = useMeshGeometry(mesh);
  const material = useSurfaceMaterial('structure', wireframe);
  const ref = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const object = ref.current;
    if (!object || !placements) return;
    updateTileMatrices(object, placements);
  }, [placements, geometry]);
  return placements
    ? <instancedMesh name="plaza-curbs" ref={ref} args={[geometry, undefined, placements.length]} material={material}
        castShadow receiveShadow raycast={noRaycast} />
    : <mesh name="plaza-curbs" geometry={geometry} material={material} castShadow receiveShadow raycast={noRaycast} />;
}

export const TileMeshObject = memo(({ mesh, wireframe = false, name, showRoadDetails = RENDER_PARAMS.roads.enabled }: TileMeshObjectProps) => {
  const geometry = useMeshGeometry(mesh);
  const material = useSurfaceMaterial('terrain', wireframe);
  return <>
    <mesh name={name} geometry={geometry} material={material} castShadow receiveShadow />
    <TileModels mesh={mesh} wireframe={wireframe} />
    {showRoadDetails && mesh.plazaCurbs && <PlazaCurbs mesh={mesh.plazaCurbs} wireframe={wireframe} />}
  </>;
});
TileMeshObject.displayName = 'TileMeshObject';

// ============================================
// 🧱 ИНСТАНСЫ ОДНОГО ТАЙЛА
// ============================================
interface TileInstancesProps {
  mesh: TileMeshData;
  placements: readonly TilePlacement[];
  wireframe?: boolean;
  showRoadDetails?: boolean;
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
  active: readonly { attribute: THREE.InstancedBufferAttribute; index: number; wave: Wave }[];
}) {
  useFrame(({ clock }, delta) => {
    for (const { attribute, index, wave } of active) {
      const previous = attribute.getW(index);
      if (previous === -2) continue;
      const time = wave.elapsedAt(clock.elapsedTime, delta);
      const elapsed = time >= wave.end ? -2 : Math.fround(time / wave.rise);
      if (previous === elapsed) continue;
      attribute.setW(index, elapsed);
      attribute.addUpdateRange(index * 4 + 3, 1);
      attribute.needsUpdate = true;
    }
  });
  return null;
}

export const TileInstances = memo(({ mesh, placements, wireframe = false, onHover, onClick, roadSegments, roadStates,
  showRoadDetails = RENDER_PARAMS.roads.enabled }: TileInstancesProps) => {
  const roadData = useMemo(() => getRoadVertexData(mesh, roadSegments), [mesh, roadSegments]);
  const instanceRoadData = useMemo(() => roadData && { coordinates: roadData.coordinates, instances: placements.length },
    [roadData, placements.length]);
  const geometry = useMeshGeometry(mesh, instanceRoadData);
  const material = useSurfaceMaterial(roadData ? 'roadTerrain' : 'terrain', wireframe);
  const ref = useRef<THREE.InstancedMesh>(null);

  const attributes = useMemo(() => Object.values(geometry.attributes).filter(
    (attribute): attribute is THREE.InstancedBufferAttribute => attribute instanceof THREE.InstancedBufferAttribute), [geometry]);
  const states = useMemo(() => attributes.map((_, slot) => placements.map(({ key }) =>
    roadStates?.get(`${key}:${roadData?.slots[slot]}`))), [attributes, placements, roadData, roadStates]);
  const active = useMemo(() => states.flatMap((rows, slot) => rows.flatMap((state, index) =>
    state && state !== 'complete' ? [{ attribute: attributes[slot], index, wave: state.wave }] : [])), [attributes, states]);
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
      {showRoadDetails && mesh.plazaCurbs && <PlazaCurbs mesh={mesh.plazaCurbs} placements={placements} wireframe={wireframe} />}
    </>
  );
});
TileInstances.displayName = 'TileInstances';

// ============================================
// 🌿 МЕШ РЕГИОНА ПОЛЕЙ
// ============================================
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
  const material = useSurfaceMaterial('terrain', wireframe);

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