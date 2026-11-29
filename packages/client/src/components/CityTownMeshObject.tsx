// packages/client/src/components/CityTownMeshObject.tsx
// ============================================
// 🏘 THREE-ОБЪЕКТ ДЛЯ ЗАСТРОЙКИ ОДНОГО ГОРОДА
// ============================================
// Обвязка над мешами из core/geometry/townMesh.ts.
//
//   • roads — площадь и улицы SDF-плейном: один плоский четырёхугольник над городом, цвета слоёв
//     и край считает шейдер по текстуре расстояний (core/geometry/townSdf.ts); при появлении
//     плавно проявляется;
//   • buckets — дома по частям от площади к краю; каждая часть растёт «из земли» масштабом
//     по y вокруг основания со своей задержкой (волна). Тени растут вместе с домами.
//
// `progress` — линейный прогресс анимации 0–1; числом (песочница) или функцией, которую зовут
// каждый кадр (игра: время считается по часам, без перерисовки React).
// Застройка не участвует в рейкасте: пикинг клеток и фич под ней работает как раньше.
// ============================================
import { memo, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { CityTownModel } from '@/core/geometry/cityTown';
import type { TownBucket } from '@/core/geometry/townMesh';
import type { TownSdfPlane } from '@/core/geometry/townSdf';
import { townHouseGrowth } from '@/core/geometry/townParams';
import { PAINTERLY_PALETTE } from '@/renderer3d/painterlySurfaces';
import { useRenderProfile } from '@/renderer3d/renderProfile';
import { useSurfaceMaterial } from '@/renderer3d/surfaceMaterials';
import { useMeshGeometry } from './TileMeshObjects';

/** Ниже этого масштаба дом не рисуется (иначе остаётся «волосок» под землёй) */
const MIN_VISIBLE_GROWTH = 0.002;

const noRaycast: THREE.Object3D['raycast'] = () => undefined;
const ROAD_PAINT = new THREE.Color(PAINTERLY_PALETTE.road);

export type TownProgress = number | (() => number);

const readProgress = (progress: TownProgress): number => (typeof progress === 'function' ? progress() : progress);

/**
 * Материал SDF-плейна: стандартный (освещение и приём теней как у остальных мешей), в который
 * вшит расчёт покрытия слоёв по текстуре расстояний. Слои смешиваются «поверх»: второстепенные
 * улицы → главные → площадь. Край — по расстоянию в экранном масштабе (fwidth), поэтому он
 * чёткий при любом зуме; цвета слоёв приходят линейными, как вершинные цвета остальных мешей.
 */
function createRoadsMaterial(roads: TownSdfPlane, texture: THREE.DataTexture) {
  const uniforms = {
    uSdf: { value: texture },
    uBand: { value: roads.band },
    uEdge: { value: roads.softness },
    uMain: { value: new THREE.Vector3(...roads.linear.main) },
    uSide: { value: new THREE.Vector3(...roads.linear.side) },
    uSquare: { value: new THREE.Vector3(...roads.linear.square) },
    uFade: { value: 1 },
  };
  const material = new THREE.MeshStandardMaterial({
    roughness: 0.9,
    metalness: 0,
    transparent: true,
    depthWrite: false,
    // Плейн лежит над поверхностью города; смещение глубины страхует от мерцания на дальнем плане
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  material.customProgramCacheKey = () => 'townRoadsSdf';
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vTownUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTownUv = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform sampler2D uSdf;
uniform float uBand;
uniform float uEdge;
uniform vec3 uMain;
uniform vec3 uSide;
uniform vec3 uSquare;
uniform float uFade;
varying vec2 vTownUv;
float townCoverage(float encoded) {
  float d = (encoded - 0.5) * 2.0 * uBand;
  float w = max(fwidth(d), uEdge);
  return clamp(0.5 - d / w, 0.0, 1.0);
}`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
{
  vec4 t = texture2D(uSdf, vTownUv);
  float cSide = townCoverage(t.g);
  float cMain = townCoverage(t.r);
  float cSquare = townCoverage(t.b);
  vec3 col = uSide;
  float a = cSide;
  float a1 = cMain + a * (1.0 - cMain);
  col = a1 > 0.0001 ? (uMain * cMain + col * a * (1.0 - cMain)) / a1 : col;
  a = a1;
  float a2 = cSquare + a * (1.0 - cSquare);
  col = a2 > 0.0001 ? (uSquare * cSquare + col * a * (1.0 - cSquare)) / a2 : col;
  a = a2;
  diffuseColor = vec4(col, a * uFade);
}`
      );
  };
  return { material, uniforms };
}

interface RoadsProps {
  roads: TownSdfPlane;
  progress: TownProgress;
  wireframe: boolean;
}

/** Площадь и улицы одним плейном с текстурой расстояний; при появлении плавно проявляются */
const TownRoadsPlane = memo(({ roads, progress, wireframe }: RoadsProps) => {
  const profile = useRenderProfile();
  const texture = useMemo(() => {
    const t = new THREE.DataTexture(roads.data, roads.width, roads.height, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.minFilter = THREE.LinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.wrapS = THREE.ClampToEdgeWrapping;
    t.wrapT = THREE.ClampToEdgeWrapping;
    t.generateMipmaps = false;
    t.needsUpdate = true;
    return t;
  }, [roads]);

  const geometry = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(roads.quad.positions, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(roads.quad.normals, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(roads.quad.uvs, 2));
    g.setIndex(new THREE.BufferAttribute(roads.quad.indices, 1));
    return g;
  }, [roads]);

  const { material, uniforms } = useMemo(() => createRoadsMaterial(roads, texture), [roads, texture]);
  const ref = useRef<THREE.Mesh>(null);

  useEffect(
    () => () => {
      texture.dispose();
      geometry.dispose();
      material.dispose();
    },
    [texture, geometry, material]
  );
  useLayoutEffect(() => {
    material.wireframe = wireframe;
    const painterly = profile === 'painterly';
    material.roughness = painterly ? 1 : 0.9;
    if (painterly) {
      const { r, g, b } = ROAD_PAINT;
      uniforms.uMain.value.set(r, g, b);
      uniforms.uSide.value.copy(uniforms.uMain.value).multiplyScalar(0.97);
      uniforms.uSquare.value.copy(uniforms.uMain.value).multiplyScalar(1.03);
    } else {
      uniforms.uMain.value.set(...roads.linear.main);
      uniforms.uSide.value.set(...roads.linear.side);
      uniforms.uSquare.value.set(...roads.linear.square);
    }
  }, [material, uniforms, roads, profile, wireframe]);

  const apply = (): void => {
    const p = readProgress(progress);
    if (ref.current) ref.current.visible = p > MIN_VISIBLE_GROWTH;
    // Проявление за первую треть прогресса: дороги появляются вместе с ростом стен, не «щёлкают»
    uniforms.uFade.value = Math.min(1, Math.max(0, p / 0.35));
  };
  useLayoutEffect(apply);
  useFrame(apply);

  return (
    <mesh
      ref={ref}
      geometry={geometry}
      material={material}
      position={[0, roads.lift, 0]}
      receiveShadow
      frustumCulled={false}
      raycast={noRaycast}
      renderOrder={profile === 'painterly' ? 2.5 : 1}
    />
  );
});
TownRoadsPlane.displayName = 'TownRoadsPlane';

interface BucketProps {
  bucket: TownBucket;
  progress: TownProgress;
  stagger: number;
  wireframe: boolean;
}

const TownBucketMesh = memo(({ bucket, progress, stagger, wireframe }: BucketProps) => {
  const geometry = useMeshGeometry(bucket.mesh);
  const material = useSurfaceMaterial('structure', wireframe);
  const ref = useRef<THREE.Mesh>(null);

  const apply = (): void => {
    const mesh = ref.current;
    if (!mesh) return;
    const value = townHouseGrowth(readProgress(progress), bucket.delay, stagger);
    mesh.visible = value > MIN_VISIBLE_GROWTH;
    mesh.scale.y = Math.max(value, MIN_VISIBLE_GROWTH);
  };
  // Первый кадр уже с правильным масштабом (без вспышки готового дома)
  useLayoutEffect(apply);
  useFrame(apply);

  return <mesh ref={ref} geometry={geometry} material={material} castShadow receiveShadow frustumCulled={false} raycast={noRaycast} />;
});
TownBucketMesh.displayName = 'TownBucketMesh';

interface CityTownMeshObjectProps {
  model: Pick<CityTownModel, 'meshes'>;
  /** Высота поверхности города в мировых координатах */
  baseY: number;
  progress?: TownProgress;
  /** Доля прогресса, на которую растянута волна (0 — все дома растут разом, как стены) */
  stagger?: number;
  wireframe?: boolean;
}

export const CityTownMeshObject = memo(
  ({ model, baseY, progress = 1, stagger = 0, wireframe = false }: CityTownMeshObjectProps) => {
    const { roads, buckets } = model.meshes;
    return (
      <group position={[0, baseY, 0]}>
        {roads && <TownRoadsPlane roads={roads} progress={progress} wireframe={wireframe} />}
        {buckets.map((bucket, i) => (
          <TownBucketMesh key={i} bucket={bucket} progress={progress} stagger={stagger} wireframe={wireframe} />
        ))}
      </group>
    );
  }
);
CityTownMeshObject.displayName = 'CityTownMeshObject';
