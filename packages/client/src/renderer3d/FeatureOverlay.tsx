// packages/client/src/renderer3d/FeatureOverlay.tsx
// ============================================
// 🖍 ПОДСВЕТКА ФИЧИ ТАЙЛА (владение / завершение)
// ============================================
// Накладывается поверх мешей, принадлежащих фиче (группы TileMeshData по
// featureId): берутся ТЕ ЖЕ треугольники, чуть приподнятые по нормали, —
// подсветка точно повторяет процедурную геометрию, включая шум и стены.
//
//   • hatch — диагональная штриховка в цветах владельцев (аналог SVG-паттерна
//             hatch-*): полосы в мировых координатах, поэтому непрерывны
//             через границы тайлов; медленно «ползут», как <animate> в SVG;
//   • completion — одно прохождение тёплого цвета по завершённому региону.
//
// Появление/исчезновение — плавное (как transition opacity .4s у .region-fill).
// ============================================
import { memo, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { ANIMATION_TIMING } from '@fiefdom/shared/core/animationTiming';
import { TILE_SIZE } from '@fiefdom/shared/core/constants';
import type { TileMeshData } from '@/core/geometry/tileMesh';
import { useRenderProfile } from './renderProfile';

/** Максимум цветов штриховки (по числу игроков) */
const MAX_COLORS = 5;
/** Ширина одной полосы, юниты (как segmentWidth в SVG) */
const STRIPE_WIDTH = 5;
/** Скорость «ползущей» штриховки, юниты/с */
const HATCH_SPEED = 2;
/** Скорость появления/исчезновения, 1/с (≈ 0.4 с как в CSS) */
const FADE_RATE = 8;
export const SWEEP_AXIS = Math.SQRT1_2;
const SWEEP_WIDTH = TILE_SIZE * 0.8;
const noRaycast: THREE.Mesh['raycast'] = () => undefined;

export interface CompletionSweep {
  readonly startTime: number;
  readonly min: number;
  readonly max: number;
}

// ============================================
// 📐 ГЕОМЕТРИЯ ПОДСВЕТКИ (кэш по мешу и фиче)
// ============================================
interface OverlayGeometryCache {
  readonly position: THREE.BufferAttribute;
  readonly normal: THREE.BufferAttribute;
  readonly byFeature: Map<string, THREE.BufferGeometry | null>;
  users: number;
}

const overlayCache = new WeakMap<TileMeshData, OverlayGeometryCache>();

function getOverlayCache(mesh: TileMeshData): OverlayGeometryCache {
  let cache = overlayCache.get(mesh);
  if (!cache) {
    cache = {
      position: new THREE.BufferAttribute(mesh.positions, 3),
      normal: new THREE.BufferAttribute(mesh.normals, 3),
      byFeature: new Map(),
      users: 0,
    };
    overlayCache.set(mesh, cache);
  }
  return cache;
}

/**
 * Геометрия подсветки фичи: вершины меша общие, индексы — только треугольники
 * её групп. null — у меша нет групп с таким featureId.
 */
function getFeatureOverlayGeometry(mesh: TileMeshData, featureId: string): THREE.BufferGeometry | null {
  const { byFeature, position, normal } = getOverlayCache(mesh);
  if (byFeature.has(featureId)) return byFeature.get(featureId) ?? null;

  const groups = mesh.groups.filter((group) => group.featureId === featureId);
  if (groups.length === 0) {
    byFeature.set(featureId, null);
    return null;
  }

  const total = groups.reduce((sum, group) => sum + group.count, 0);
  const indices = new Uint32Array(total);
  let offset = 0;
  for (const group of groups) {
    indices.set(mesh.indices.subarray(group.start, group.start + group.count), offset);
    offset += group.count;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', position);
  geometry.setAttribute('normal', normal);
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  byFeature.set(featureId, geometry);
  return geometry;
}

// ============================================
// 🎨 ШЕЙДЕР
// ============================================
const VERTEX_SHADER = /* glsl */ `
  uniform float uLift;
  varying vec3 vWorld;
  varying float vUp;

  void main() {
    vec4 world = modelMatrix * vec4(position + normal * uLift, 1.0);
    vWorld = world.xyz;
    vUp = normal.y;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uColors[${MAX_COLORS}];
  uniform int uCount;
  uniform float uTime;
  uniform float uOpacity;
  uniform bool uCompletion;
  uniform float uSweepPosition;
  uniform float uSweepWidth;
  uniform bool uQuiet;
  varying vec3 vWorld;
  varying float vUp;

  void main() {
    float along = (vWorld.x + vWorld.z) * ${SWEEP_AXIS};
    float top = smoothstep(0.25, 0.65, vUp);
    if (uCompletion) {
      float band = 1.0 - smoothstep(0.0, uSweepWidth, abs(along - uSweepPosition));
      gl_FragColor = vec4(uColors[0], top * uOpacity * mix(0.52, 1.0, band));
      #include <colorspace_fragment>
      return;
    }

    float seg = uQuiet ? 10.0 : ${STRIPE_WIDTH.toFixed(1)};
    float cell = seg * 2.0;
    float period = cell * float(uCount);

    // Полосы под 45° в мировых координатах + дрейф по времени
    float u = along + (uQuiet ? 0.0 : uTime);
    float m = mod(u, period);
    int index = int(floor(m / cell));
    index = clamp(index, 0, ${MAX_COLORS - 1});
    float inBand = m - float(index) * cell;

    // Сглаживание краёв полос по размеру пикселя
    float aa = clamp(fwidth(u), 0.0001, seg * 0.45);
    float stripe = smoothstep(0.0, aa, inBand) * (1.0 - smoothstep(seg - aa, seg, inBand));

    float coverage = uQuiet ? mix(0.65, 1.0, stripe) * top : stripe;
    float alpha = coverage * uOpacity;
    if (alpha < 0.003) discard;

    gl_FragColor = vec4(uColors[index], alpha);
    #include <colorspace_fragment>
  }
`;

function createOverlayMaterial(completing: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    uniforms: {
      uColors: { value: Array.from({ length: MAX_COLORS }, () => new THREE.Color('#ffffff')) },
      uCount: { value: 1 },
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uCompletion: { value: completing },
      uSweepPosition: { value: 0 },
      uSweepWidth: { value: SWEEP_WIDTH },
      uLift: { value: 0 },
      uQuiet: { value: false },
    },
    transparent: true,
    toneMapped: false,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
}

// ============================================
// 🖍 КОМПОНЕНТ
// ============================================
interface FeatureOverlayProps {
  mesh: TileMeshData;
  featureId: string;
  colors: readonly string[];
  /** Целевая непрозрачность владения или пик прохода завершения. */
  opacity: number;
  completion?: CompletionSweep;
}

export const FeatureOverlay = memo(
  ({ mesh, featureId, colors, opacity, completion }: FeatureOverlayProps) => {
    const quiet = useRenderProfile() === 'painterly';
    const completing = completion !== undefined;
    const geometry = useMemo(() => getFeatureOverlayGeometry(mesh, featureId), [mesh, featureId]);
    const material = useMemo(() => createOverlayMaterial(completing), [completing]);
    const meshRef = useRef<THREE.Mesh>(null);

    // Цвета переписываем в uniform-массив; ключ-строка не даёт эффекту сработать впустую
    const colorsKey = colors.join('|');
    useEffect(() => {
      const list = colorsKey.split('|').slice(0, MAX_COLORS);
      const uniformColors = material.uniforms.uColors.value as THREE.Color[];
      list.forEach((hex, i) => uniformColors[i].set(hex));
      material.uniforms.uCount.value = Math.max(1, list.length);
    }, [material, colorsKey]);

    useEffect(() => () => material.dispose(), [material]);

    useEffect(() => {
      if (!geometry) return;
      const cache = getOverlayCache(mesh);
      cache.users++;
      return () => {
        // Each feature geometry shares GPU position and normal attributes with this mesh.
        if (--cache.users === 0) {
          for (const shared of cache.byFeature.values()) shared?.dispose();
        }
      };
    }, [geometry, mesh]);

    useFrame((state, delta) => {
      const uniforms = material.uniforms;
      uniforms.uTime.value = state.clock.elapsedTime * HATCH_SPEED;
      uniforms.uQuiet.value = quiet;
      uniforms.uLift.value = quiet || completing ? 0 : 0.4;

      if (completion) {
        const progress = (Date.now() - completion.startTime) / ANIMATION_TIMING.regionMs;
        const rise = THREE.MathUtils.smoothstep(progress, 0, 0.13);
        const fade = 1 - THREE.MathUtils.smoothstep(progress, 0.45, 1);
        const sweep = THREE.MathUtils.clamp((progress - 0.04) / 0.56, 0, 1);
        uniforms.uSweepPosition.value = THREE.MathUtils.lerp(completion.min - SWEEP_WIDTH, completion.max + SWEEP_WIDTH, sweep);
        uniforms.uOpacity.value = opacity * rise * fade;
      } else {
        const target = quiet ? opacity * 0.35 : opacity;
        uniforms.uOpacity.value = THREE.MathUtils.damp(uniforms.uOpacity.value as number, target, FADE_RATE, delta);
      }

      if (meshRef.current) meshRef.current.visible = (uniforms.uOpacity.value as number) > 0.004;
    });

    if (!geometry) return null;
    return (
      <mesh
        ref={meshRef}
        geometry={geometry}
        material={material}
        name={completing ? 'completion-overlay' : 'ownership-overlay'}
        renderOrder={completing ? 2.25 : 2}
        raycast={noRaycast}
        frustumCulled={false}
      />
    );
  }
);
FeatureOverlay.displayName = 'FeatureOverlay';
