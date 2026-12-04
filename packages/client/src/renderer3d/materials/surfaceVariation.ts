/** Детерминированная вариативность поверхности для шейдеров Painterly. */
import { FrontSide, type MeshStandardMaterial } from 'three';
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import { RECEIVER_PLANE_SHADOW_CHUNK } from '../lighting/shadowSampling';

const PATCH_SIZE = 1.25 * TILE_SIZE;

const WORLD_POSITION = /* glsl */ `
  vec4 paintWorld = vec4(transformed, 1.0);
  #ifdef USE_BATCHING
    paintWorld = batchingMatrix * paintWorld;
  #endif
  #ifdef USE_INSTANCING
    paintWorld = instanceMatrix * paintWorld;
  #endif
  vPaintPosition = vec3((modelMatrix * paintWorld).xz, aPaintSurface.y);
`;

const VALUE_NOISE = /* glsl */ `
  uniform float uPaintPatchSize;
  varying vec3 vPaintPosition;

  float paintHash(vec2 cell) {
    vec3 p = fract(vec3(cell.xyx) * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  float paintValueNoise(vec2 position) {
    vec2 cell = floor(position);
    vec2 t = fract(position);
    t = t * t * (3.0 - 2.0 * t);
    return mix(
      mix(paintHash(cell), paintHash(cell + vec2(1.0, 0.0)), t.x),
      mix(paintHash(cell + vec2(0.0, 1.0)), paintHash(cell + vec2(1.0, 1.0)), t.x),
      t.y
    );
  }
`;

export function applySurfaceVariation(material: MeshStandardMaterial, terrain: boolean): void {
  const patchSize = { value: PATCH_SIZE };
  material.customProgramCacheKey = () => terrain ? 'surface-terrain' : 'surface-structure';
  if (!terrain) material.shadowSide = FrontSide;
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec3 aPaintColor;
        attribute vec2 aPaintSurface;
        varying vec4 vPaint;
        ${terrain ? 'varying vec3 vPaintPosition;' : ''}
      `)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPaint = vec4(aPaintColor, aPaintSurface.x);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vPaint;')
      .replace('#include <shadowmap_pars_fragment>', terrain
        ? RECEIVER_PLANE_SHADOW_CHUNK
        : `#define SHADOW_STRUCTURE\n${RECEIVER_PLANE_SHADOW_CHUNK}`)
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vPaint.rgb;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor *= vPaint.a;');

    if (terrain) {
      shader.uniforms.uPaintPatchSize = patchSize;
      shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>${WORLD_POSITION}`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>${VALUE_NOISE}`)
        .replace('#include <color_fragment>', `#include <color_fragment>
          float paintNoise = paintValueNoise(vPaintPosition.xy / uPaintPatchSize);
          diffuseColor.rgb *= 1.0 + (paintNoise * 2.0 - 1.0) * vPaintPosition.z;
        `);
    }
  };
}
