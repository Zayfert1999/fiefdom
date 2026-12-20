/** Отрисовывает ограниченный по времени импульс на кэшированных поверхностях доски. */
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import type { Point } from '@fiefdom/shared/geometry/types';
import type { TileMeshData } from '@/geometry/tile/tileMesh';
import { ROAD_DELAY_GLSL } from '../materials/roadSurface';
import type { ActiveRoadSurface } from '../roads/roadPlayback';
import type { CompletionRenderParams } from '../config/renderParams';
import { useFeatureOverlayGeometry } from './FeatureOverlay';
import { pulsePhase, type cityPulseTiming, type CompletionClock } from './completionTiming';
import { reportFirstDraw } from '../rendererStats';

const noRaycast: THREE.Mesh['raycast'] = () => undefined;
const highlightDrawn = reportFirstDraw('completion-highlight-drawn', 'Отрисована подсветка завершения');
export const MAX_FIELD_CELLS = 9;

export interface TilePulse {
  clock: CompletionClock;
  delay: number;
  duration: number;
}

export interface FieldCellPulse {
  x: number;
  y: number;
  pulses: readonly TilePulse[];
}

export interface CitySurfacePulse extends ReturnType<typeof cityPulseTiming> {
  clock: CompletionClock;
  center: Point;
}

const VERTEX_SHADER = /* glsl */ `
  varying vec2 vPosition;
  varying float vUp;
  #ifdef ROAD_COMPLETION
    attribute vec2 aRoadCoord;
    varying float vRoadAxis;
  #endif
  void main() {
    vPosition = position.xz;
    vUp = normal.y;
    #ifdef ROAD_COMPLETION
      vRoadAxis = aRoadCoord.y;
    #endif
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uTilePhase;
  varying vec2 vPosition;
  varying float vUp;

  #ifdef MASKED_FIELD
    uniform vec3 uCells[${MAX_FIELD_CELLS}];
  #endif
  #ifdef ROAD_COMPLETION
    uniform vec3 uRoad;
    uniform float uRoadRise;
    uniform vec2 uRoadTime;
    varying float vRoadAxis;
    ${ROAD_DELAY_GLSL}
  #endif
  #ifdef CITY_COMPLETION
    uniform vec2 uCenter;
    uniform vec3 uCityDelay;
    uniform vec2 uCityTime;
  #endif

  float phase(float elapsed, float duration) {
    if (!(elapsed > 0.0 && elapsed < duration) || isinf(duration)) return 0.0;
    return 1.0 - abs(2.0 * (elapsed / duration) - 1.0);
  }

  void main() {
    float front = uTilePhase;
    #ifdef MASKED_FIELD
      // Общий меш поля хранит координаты доски. Полуоткрытая клетка
      // даёт ровно одну маску и на стыках исходных тайлов.
      vec2 cell = floor(vPosition / ${TILE_SIZE.toFixed(1)} + 0.5);
      for (int i = 0; i < ${MAX_FIELD_CELLS}; i++) {
        if (all(equal(cell, uCells[i].xy))) front = max(front, uCells[i].z);
      }
    #endif
    #ifdef ROAD_COMPLETION
      front = max(front, phase(uRoadTime.x - roadDelay(uRoad, vRoadAxis) * uRoadRise, uRoadTime.y));
    #endif
    #ifdef CITY_COMPLETION
      float delay = min(uCityDelay.z, uCityDelay.x + distance(uCenter, vPosition) * uCityDelay.y);
      front = max(front, phase(uCityTime.x - delay, uCityTime.y));
    #endif

    // Смешиваем фазы до покрытия: город или дорога на тайле монастыря
    // получают один проход цвета с максимальной интенсивностью.
    float alpha = uOpacity * smoothstep(0.0, 1.0, front) * smoothstep(0.0, 0.45, vUp);
    if (alpha < 0.003) discard;
    gl_FragColor = vec4(uColor, alpha);
    #include <colorspace_fragment>
  }
`;

function peak(pulses: readonly TilePulse[], frame: number, delta: number) {
  let phase = 0;
  for (const { clock, delay, duration } of pulses) {
    phase = Math.max(phase, pulsePhase(clock.elapsedAt(frame, delta) - delay, duration));
  }
  return phase;
}

interface CompletionSurfaceProps {
  mesh: TileMeshData;
  featureId: string;
  params: CompletionRenderParams;
  road?: { state: ActiveRoadSurface; coordinates: Float32Array };
  city?: CitySurfacePulse;
  cells?: readonly FieldCellPulse[];
  pulses?: readonly TilePulse[];
}

export function CompletionSurface({ mesh, featureId, params, road, city, cells, pulses }: CompletionSurfaceProps) {
  const geometry = useFeatureOverlayGeometry(mesh, featureId);
  const coordinates = road?.coordinates;
  useLayoutEffect(() => {
    if (geometry && coordinates && !geometry.hasAttribute('aRoadCoord')) {
      geometry.setAttribute('aRoadCoord', new THREE.BufferAttribute(coordinates, 2));
    }
  }, [geometry, coordinates]);

  const masked = !!cells, onRoad = !!road, inCity = !!city;
  const { color, opacity } = params;
  const material = useMemo(() => new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    defines: {
      ...(masked && { MASKED_FIELD: 1 }),
      ...(onRoad && { ROAD_COMPLETION: 1 }),
      ...(inCity && { CITY_COMPLETION: 1 }),
    },
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uOpacity: { value: opacity },
      uTilePhase: { value: 0 },
      uCells: { value: Array.from({ length: MAX_FIELD_CELLS }, () => new THREE.Vector3()) },
      uRoad: { value: new THREE.Vector3() },
      uRoadRise: { value: 1 },
      uRoadTime: { value: new THREE.Vector2(0, 1) },
      uCenter: { value: new THREE.Vector2() },
      uCityDelay: { value: new THREE.Vector3() },
      uCityTime: { value: new THREE.Vector2(0, 1) },
    },
    transparent: true,
    toneMapped: false,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  }), [masked, onRoad, inCity, color, opacity]);
  const ref = useRef<THREE.Mesh>(null);

  useEffect(() => () => material.dispose(), [material]);
  useLayoutEffect(() => {
    const u = material.uniforms;
    if (road) {
      const { wave, index } = road.state;
      u.uRoad.value.set(...wave.surface[index]);
      u.uRoadRise.value = wave.rise;
      u.uRoadTime.value.y = wave.pulseMs;
    }
    if (city) {
      u.uCenter.value.set(...city.center);
      u.uCityDelay.value.set(city.start, city.delayPerUnit, city.last);
      u.uCityTime.value.y = city.duration;
    }
  }, [material, road, city]);

  useFrame(({ clock }, delta) => {
    const frame = clock.elapsedTime;
    const u = material.uniforms;
    u.uTilePhase.value = pulses ? peak(pulses, frame, delta) : 0;
    let active = u.uTilePhase.value > 0;
    if (cells) {
      for (let i = 0; i < MAX_FIELD_CELLS; i++) {
        const cell = cells[i];
        const phase = cell ? peak(cell.pulses, frame, delta) : 0;
        u.uCells.value[i].set(cell?.x ?? 0, cell?.y ?? 0, phase);
        active ||= phase > 0;
      }
    }
    if (road) {
      const { wave } = road.state;
      const elapsed = wave.clock.elapsedAt(frame, delta);
      u.uRoadTime.value.x = elapsed;
      active ||= elapsed < wave.pulseEnd;
    }
    if (city) {
      const elapsed = city.clock.elapsedAt(frame, delta);
      u.uCityTime.value.x = elapsed;
      active ||= elapsed < city.last + city.duration;
    }
    if (ref.current) ref.current.visible = active;
  });

  if (!geometry) return null;
  return <mesh ref={ref} geometry={geometry} material={material} name="completion-overlay"
    {...highlightDrawn} renderOrder={2.75} raycast={noRaycast} frustumCulled={false} visible={false} />;
}
