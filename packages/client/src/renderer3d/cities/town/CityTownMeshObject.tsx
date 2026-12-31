/** Рисует застройку города, улицы и рост геометрии при завершении. */
// Обвязка над мешами из geometry/city/town/townMesh.ts.
//
//   • roads — площадь и улицы SDF-плейном: один плоский четырёхугольник над городом, цвета слоёв
//     и край считает шейдер по текстуре расстояний (geometry/city/town/townSdf.ts); при появлении
//     плавно проявляется;
//   • centerProps — модели на уровне площади, растут одновременно без задержки.
//   • buckets — дома по частям от площади к краю; каждая часть растёт «из земли» масштабом
//     по y вокруг основания со своей задержкой (волна). Тени растут вместе с домами.
//
// `progress` — линейный прогресс анимации 0–1; числом (песочница) или функцией, которую зовут
// каждый кадр (игра: время считается по часам, без перерисовки React).
// Застройка не участвует в рейкасте: пикинг клеток и фич под ней остаётся доступен.
import { townModelScale } from '@/geometry/tile/decorBounds';
import { getTileModel, hasTileModel, useTileDecorReady } from '../../tiles/tileModelRegistry';
import { RENDER_PARAMS, type RenderParams } from '../../config/renderParams';
import { memo, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { useShadowCaster, useShadowInvalidation } from '../../lighting/shadowInvalidation';
import * as THREE from 'three';
import { logger } from '@/utils/logger';
import type { CityTownModel } from '@/geometry/city/town/cityTown';
import type { TownBucket } from '@/geometry/city/town/townMesh';
import type { TownSdfPlane } from '@/geometry/city/town/townSdf';
import { townHouseGrowth } from '@/geometry/city/town/townParams';
import { PAINTERLY_PALETTE } from '@/theme/renderPalette';
import { useSurfaceMaterial } from '@/renderer3d/materials/surfaceMaterials';
import { useMeshGeometry } from '../../tiles/TileMeshObjects';
import { reportFirstDraw } from '../../rendererStats';

/** Ниже этого масштаба дом не рисуется (иначе остаётся «волосок» под землёй) */
const MIN_VISIBLE_GROWTH = 0.002;

const noRaycast: THREE.Object3D['raycast'] = () => undefined;
const ROAD_PAINT = new THREE.Color(PAINTERLY_PALETTE.roadCompleted);
const roadsDrawn = reportFirstDraw('city-sdf-drawn', 'Отрисованы улицы города с SDF');
const housesDrawn = reportFirstDraw('city-houses-drawn', 'Отрисована застройка города');

type TownRoadStyle = RenderParams['materials']['townRoads'];

export type TownProgress = number | (() => number);

const readProgress = (progress: TownProgress): number => (typeof progress === 'function' ? progress() : progress);

/**
 * Материал SDF-плейна: стандартный (освещение и приём теней как у остальных мешей), в который
 * вшит расчёт покрытия слоёв по текстуре расстояний. Слои смешиваются «поверх»: второстепенные
 * улицы → главные → площадь. Край — по расстоянию в экранном масштабе (fwidth), поэтому он
 * чёткий при любом зуме; цвета слоёв приходят линейными, как вершинные цвета остальных мешей.
 */
function createRoadsMaterial(roads: TownSdfPlane, texture: THREE.DataTexture, softness: number) {
  const roadColor = new THREE.Vector3(ROAD_PAINT.r, ROAD_PAINT.g, ROAD_PAINT.b);
  const uniforms = {
    uSdf: { value: texture },
    uBand: { value: roads.band },
    uEdge: { value: softness },
    uMain: { value: roadColor },
    uSide: { value: roadColor.clone().multiplyScalar(0.97) },
    uSquare: { value: roadColor.clone().multiplyScalar(1.03) },
    uFade: { value: 1 },
  };
  const material = new THREE.MeshStandardMaterial({
    ...RENDER_PARAMS.materials.surface,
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
  style: TownRoadStyle;
  progress: TownProgress;
  wireframe: boolean;
}

/** Площадь и улицы одним плейном с текстурой расстояний; при появлении плавно проявляются */
const TownRoadsPlane = memo(({ roads, style, progress, wireframe }: RoadsProps) => {
  useLayoutEffect(() => {
    logger.info('renderer', 'city-sdf-texture', 'Подготовлена SDF-текстура улиц города', {
      fields: { width: roads.width, height: roads.height },
    });
  }, [roads]);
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

  const { material, uniforms } = useMemo(() => createRoadsMaterial(roads, texture, style.softness), [roads, texture, style.softness]);
  const ref = useRef<THREE.Mesh>(null);

  // Смена материала (например, мягкости границы) не меняет SDF и геометрию.
  useEffect(() => () => texture.dispose(), [texture]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => material.dispose(), [material]);
  useLayoutEffect(() => {
    material.wireframe = wireframe;
  }, [material, wireframe]);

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
      position={[0, style.lift, 0]}
      receiveShadow
      frustumCulled={false}
      raycast={noRaycast}
      renderOrder={2.5}
      {...roadsDrawn}
    />
  );
});
TownRoadsPlane.displayName = 'TownRoadsPlane';

interface GrowthProps {
  progress: TownProgress;
  stagger: number;
  wireframe: boolean;
}

function useTownGrowth<T extends THREE.Object3D>(progress: TownProgress, delay: number, stagger: number) {
  const ref = useRef<T>(null);
  const invalidate = useShadowInvalidation();

  const apply = (): void => {
    const mesh = ref.current;
    if (!mesh) return;
    const value = townHouseGrowth(readProgress(progress), delay, stagger);
    const visible = value > MIN_VISIBLE_GROWTH;
    const scale = Math.max(value, MIN_VISIBLE_GROWTH);
    if (mesh.visible !== visible || (visible && mesh.scale.y !== scale)) {
      invalidate?.(value >= 1 ? 'animation end' : 'animation', value >= 1);
    }
    mesh.visible = visible;
    mesh.scale.y = scale;
  };
  // Первый кадр уже с правильным масштабом (без вспышки готового дома)
  useLayoutEffect(apply);
  useFrame(apply);

  return ref;
}

const TownBucketMesh = memo(({ bucket, progress, stagger, wireframe }: GrowthProps & { bucket: TownBucket }) => {
  const geometry = useMeshGeometry(bucket.mesh);
  useShadowCaster(geometry, wireframe);
  const material = useSurfaceMaterial('structure', wireframe);
  const ref = useTownGrowth<THREE.Mesh>(progress, bucket.delay, stagger);
  return <mesh ref={ref} geometry={geometry} material={material} {...housesDrawn}
    castShadow receiveShadow frustumCulled={false} raycast={noRaycast} />;
});
TownBucketMesh.displayName = 'TownBucketMesh';

/** Единый рост группы сохраняет масштаб оснований и не затрагивает геометрию реестра. */
function TownCenterProps({ sites, progress, stagger, wireframe, lift }: GrowthProps & {
  sites: CityTownModel['centerProps'];
  lift: number;
}) {
  const ref = useTownGrowth<THREE.Group>(progress, 0, stagger);
  const ready = useTileDecorReady();
  useShadowCaster(sites, lift, wireframe, ready);
  const material = useSurfaceMaterial('structure', wireframe);

  return (
    <group ref={ref} position={[0, lift, 0]} dispose={null}>
      {ready && sites.map(({ x, z, kind }, index) => hasTileModel(kind) && (
        <mesh key={index} name={kind} position={[x, 0, z]} geometry={getTileModel(kind).geometry}
          material={material} scale={townModelScale(kind)}
          castShadow receiveShadow raycast={noRaycast} />
      ))}
    </group>
  );
}

interface CityTownMeshObjectProps {
  model: Pick<CityTownModel, 'meshes' | 'squares' | 'centerProps'>;
  roadStyle?: TownRoadStyle;
  /** Высота поверхности города в мировых координатах */
  baseY: number;
  progress?: TownProgress;
  /** Доля прогресса, на которую растянута волна (0 — все дома растут разом, как стены) */
  stagger?: number;
  wireframe?: boolean;
}

export const CityTownMeshObject = memo(
  ({ model, roadStyle = RENDER_PARAMS.materials.townRoads, baseY, progress = 1, stagger = 0, wireframe = false }: CityTownMeshObjectProps) => {
    useShadowCaster(baseY);
    const { roads, buckets } = model.meshes;
    return (
      <group position={[0, baseY, 0]}>
        {roads && <TownRoadsPlane roads={roads} style={roadStyle} progress={progress} wireframe={wireframe} />}
        {model.centerProps.length > 0 && (
          <TownCenterProps sites={model.centerProps} lift={roadStyle.lift} progress={progress} stagger={stagger} wireframe={wireframe} />
        )}
        {buckets.map((bucket, i) => (
          <TownBucketMesh key={i} bucket={bucket} progress={progress} stagger={stagger} wireframe={wireframe} />
        ))}
      </group>
    );
  }
);
CityTownMeshObject.displayName = 'CityTownMeshObject';
