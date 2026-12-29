/** Вариативность Painterly и смена базового цвета дороги по общему фронту строительства. */
import { Color, FrontSide, type MeshStandardMaterial } from 'three';
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import { RECEIVER_PLANE_SHADOW_CHUNK } from '../lighting/shadowSampling';
import { PAINTERLY_PALETTE } from '@/theme/renderPalette';
import { ROAD_DELAY_GLSL, ROAD_SLOTS } from './roadSurface';
import { DEFAULT_HEIGHT_SHADING, type createHeightShading } from './heightShading';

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

export function applySurfaceVariation(material: MeshStandardMaterial, terrain: boolean, roads = false,
  field = false, shading: ReturnType<typeof createHeightShading> = DEFAULT_HEIGHT_SHADING): void {
  const patchSize = { value: PATCH_SIZE };
  material.customProgramCacheKey = () => field
    ? (roads ? 'surface-field-roads' : 'surface-field')
    : (roads ? 'surface-terrain-roads' : terrain ? 'surface-terrain' : 'surface-structure');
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
    if (field) {
      Object.assign(shader.uniforms, shading.field);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec3 aFieldShade;\nvarying vec3 vFieldShade;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFieldShade = aFieldShade;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec3 vFieldShade;
          uniform vec2 uFieldBrightness;
          uniform bool uFieldGradient;
          uniform float uFieldFlat;
          uniform vec3 uFieldLowTint, uFieldHighTint;
        `)
        .replace('#include <color_fragment>', `#include <color_fragment>
          if (uFieldGradient && vFieldShade.z > 0.5) {
            float elevation = vFieldShade.x;
            float brightness = elevation < 0.5
              ? mix(uFieldBrightness.x, 1.0, smoothstep(0.0, 0.5, elevation))
              : mix(1.0, uFieldBrightness.y, smoothstep(0.5, 1.0, elevation));
            vec3 tint = mix(vec3(1.0), uFieldLowTint, 1.0 - smoothstep(0.0, 0.5, elevation));
            tint = mix(tint, uFieldHighTint, smoothstep(0.5, 1.0, elevation));
            diffuseColor.rgb *= mix(vec3(1.0), tint * brightness, vFieldShade.y);
          }
        `)
        .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
          // Производные и нормаль Three заданы в пространстве камеры.
          if (uFieldFlat > 0.0) {
            vec3 face = cross(dFdx(vViewPosition), dFdy(vViewPosition));
            if (vFieldShade.z > 0.5 && dot(face, face) > 0.0) {
              face = normalize(face);
              if (dot(face, normal) < 0.0) face = -face;
              normal = normalize(mix(normal, face, uFieldFlat));
            }
          }
        `);
    }
    if (!terrain) {
      Object.assign(shader.uniforms, shading.model);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying float vModelHeight;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvModelHeight = aPaintSurface.y;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          varying float vModelHeight;
          uniform bool uModelGradient;
          uniform vec2 uModelBrightness[${shading.model.uModelBrightness.value.length}];
        `)
        .replace('diffuseColor.rgb *= vPaint.rgb;', `diffuseColor.rgb *= vPaint.rgb;
          if (uModelGradient && vModelHeight >= 2.0) {
            int kind = int(floor(vModelHeight * 0.5));
            float height = vModelHeight - 2.0 * float(kind) - 0.25;
            vec2 brightness = uModelBrightness[kind];
            diffuseColor.rgb *= mix(brightness.x, brightness.y, smoothstep(0.0, 1.0, height));
          }
        `);
    }
    if (roads) {
      const slots = Array.from({ length: ROAD_SLOTS }, (_, index) => index);
      shader.uniforms.uRoadCompletedColor = { value: new Color(PAINTERLY_PALETTE.roadCompleted) };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          attribute vec2 aRoadCoord;
          #ifdef USE_INSTANCING
          ${slots.map(index => `attribute vec4 aRoadState${index};`).join('\n')}
          #else
          attribute vec4 aRoadState;
          #endif
          varying vec4 vRoadState;
          varying float vRoadAxis;
        `)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vRoadState = vec4(0.0, 0.0, 0.0, -1.0);
          vRoadAxis = aRoadCoord.y;
          #ifdef USE_INSTANCING
          ${slots.map(index => `if (aRoadCoord.x == ${index + 1}.0) vRoadState = aRoadState${index};`).join('\n')}
          #else
          vRoadState = aRoadState;
          #endif
        `);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform vec3 uRoadCompletedColor;
          varying vec4 vRoadState;
          varying float vRoadAxis;
          ${ROAD_DELAY_GLSL}
        `)
        .replace('diffuseColor.rgb *= vPaint.rgb;', `
          float delay = roadDelay(vRoadState.xyz, vRoadAxis);
          float completion = vRoadState.w < 0.0 ? step(vRoadState.w, -1.5)
            : smoothstep(0.0, 1.0, vRoadState.w - delay);
          diffuseColor.rgb *= mix(vPaint.rgb, uRoadCompletedColor, completion);
        `);
    }
  };
}
