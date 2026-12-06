/** Вершинная анимация городского флага для цветового прохода Painterly и карты теней. */
import * as THREE from 'three';
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import { applySurfaceVariation } from '@/renderer3d/materials/surfaceVariation';

const WIND_VERTEX = /* glsl */ `
  uniform float uWindTime;
  uniform vec4 uClothBounds;

  float clothOffset(vec3 p) {
    float width = uClothBounds.z;
    float along = clamp((p.x - uClothBounds.x) / width, 0.0, 1.0);
    float across = (p.y - uClothBounds.y) / uClothBounds.w;
    float phase = 0.0;
    #ifdef USE_INSTANCING
      // Положение крыши в тайлах задаёт общий фронт ветра на всей доске.
      phase = dot(instanceMatrix[3].xz, vec2(0.78, 0.36)) / ${TILE_SIZE.toFixed(1)};
    #endif
    float wave = sin(6.7 * along - 3.8 * uWindTime + phase + 0.42 * across);
    float ripple = sin(10.3 * along - 6.1 * uWindTime + 1.6 * phase - 0.9 * across);
    return width * along * along * (0.13 * wave + 0.045 * ripple);
  }
`;

export function createFlagWind(bounds: THREE.Box3) {
  const size = bounds.getSize(new THREE.Vector3());
  const clothBounds = { value: new THREE.Vector4(bounds.min.x, bounds.min.y, size.x, size.y) };
  const time = { value: 0 };
  // Плоские нормали вычисляются по уже смещённым граням. Так сгибы сетки
  // меняют освещение вместе с силуэтом и сохраняют гранёный стиль модели.
  const fabric = new THREE.MeshStandardMaterial({ roughness: 1, flatShading: true, side: THREE.DoubleSide });
  applySurfaceVariation(fabric, false);
  fabric.shadowSide = THREE.DoubleSide;
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  for (const material of [fabric, depth]) {
    const prepareSurface = material.onBeforeCompile.bind(material);
    material.customProgramCacheKey = () => material === fabric ? 'flag-wind-surface' : 'flag-wind-depth';
    material.onBeforeCompile = (shader, renderer) => {
      prepareSurface(shader, renderer);
      shader.uniforms.uWindTime = time;
      shader.uniforms.uClothBounds = clothBounds;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${WIND_VERTEX}`)
        .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.z += clothOffset(position);');
    };
  }
  return { fabric, depth, time };
}
