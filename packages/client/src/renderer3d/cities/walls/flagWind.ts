/** Общая деформация полотна и uniforms для основного прохода и карты теней. */
import * as THREE from 'three';
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import type { FlagWindParams } from '@/renderer3d/config/renderParams';

const WIND_VERTEX = /* glsl */ `
  uniform float uWindTime;
  uniform float uWindEnabled;
  uniform float uWindAmplitude;
  uniform float uWindFrequency;
  uniform float uWindSpeed;
  uniform float uWindSecondaryAmplitude;
  uniform float uWindSecondaryFrequency;
  uniform float uWindSecondarySpeed;
  uniform vec2 uWindDirection;
  uniform vec4 uClothBounds;

  float clothOffset(vec3 p) {
    if (uWindEnabled == 0.0) return 0.0;
    float width = uClothBounds.z;
    float along = clamp((p.x - uClothBounds.x) / width, 0.0, 1.0);
    float across = (p.y - uClothBounds.y) / uClothBounds.w;
    float phase = 0.0;
    #ifdef USE_INSTANCING
      // Косой фронт сохраняет разброс фаз в соседних рядах башен.
      // Его поворот следует за направлением полотна в плоскости XZ.
      vec2 phaseDirection = 0.78 * uWindDirection + 0.36 * vec2(-uWindDirection.y, uWindDirection.x);
      vec2 roof = (modelMatrix * instanceMatrix[3]).xz;
      phase = dot(roof, phaseDirection) / ${TILE_SIZE.toFixed(1)};
    #endif
    // Поперечные поправки задают небольшой перекос гребней вдоль высоты полотна.
    float wave = sin(uWindFrequency * along - uWindSpeed * uWindTime + phase + 0.42 * across);
    float ripple = sin(uWindSecondaryFrequency * along - uWindSecondarySpeed * uWindTime + 1.6 * phase - 0.9 * across);
    return width * along * along * (uWindAmplitude * wave + uWindSecondaryAmplitude * ripple);
  }
`;

export function attachFlagWind(fabric: THREE.MeshStandardMaterial, depth: THREE.MeshDepthMaterial, bounds: THREE.Vector4) {
  const uniforms = {
    uWindTime: { value: 0 },
    uWindEnabled: { value: 0 },
    uWindAmplitude: { value: 0 },
    uWindFrequency: { value: 0 },
    uWindSpeed: { value: 0 },
    uWindSecondaryAmplitude: { value: 0 },
    uWindSecondaryFrequency: { value: 0 },
    uWindSecondarySpeed: { value: 0 },
    uWindDirection: { value: new THREE.Vector2(1, 0) },
    uClothBounds: { value: bounds },
  };
  for (const material of [fabric, depth]) {
    const prepareSurface = material.onBeforeCompile.bind(material);
    material.customProgramCacheKey = () => material === fabric ? 'flag-wind-surface' : 'flag-wind-depth';
    material.onBeforeCompile = (shader, renderer) => {
      prepareSurface(shader, renderer);
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${WIND_VERTEX}`)
        .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.z += clothOffset(position);');
    };
  }
  return {
    time: uniforms.uWindTime,
    setParams(params: FlagWindParams) {
      const angle = THREE.MathUtils.degToRad(params.directionDegrees);
      uniforms.uWindDirection.value.set(Math.cos(angle), -Math.sin(angle));
      uniforms.uWindEnabled.value = Number(params.enabled);
      uniforms.uWindAmplitude.value = params.amplitude;
      uniforms.uWindFrequency.value = params.frequency;
      uniforms.uWindSpeed.value = params.speed;
      uniforms.uWindSecondaryAmplitude.value = params.secondaryAmplitude;
      uniforms.uWindSecondaryFrequency.value = params.secondaryFrequency;
      uniforms.uWindSecondarySpeed.value = params.secondarySpeed;
    },
  };
}
