import { ShaderChunk } from 'three';

const RECEIVER_PLANE = /* glsl */ `
  #if defined( SHADOWMAP_TYPE_PCF_SOFT )
    vec2 structureDepthGradient(vec3 coord) {
      vec3 dx = dFdx(coord);
      vec3 dy = dFdy(coord);
      float determinant = dx.x * dy.y - dx.y * dy.x;
      if (abs(determinant) < 1e-10) return vec2(0.0);
      return vec2(dx.z * dy.y - dy.z * dx.y, dx.x * dy.z - dy.x * dx.z) / determinant;
    }

    float structureShadowCompare(sampler2D shadowMap, vec2 uv, vec3 receiver, vec2 depthGradient) {
      float depthDelta = dot(depthGradient, uv - receiver.xy);
      return texture2DCompare(shadowMap, uv, receiver.z + depthDelta);
    }
  #endif
`;

// Keep Three r179's PCF kernel and weights. For structures casting with their front
// faces, compare each tap against the receiver plane at that tap's location.
export const STRUCTURE_SHADOW_CHUNK = ShaderChunk.shadowmap_pars_fragment
  .replace('float getShadow( ', `${RECEIVER_PLANE}\nfloat getShadow( `)
  .replace('shadowCoord.z += shadowBias;', /* glsl */ `
    shadowCoord.z += shadowBias;
    #if defined( SHADOWMAP_TYPE_PCF_SOFT )
      vec2 receiverGradient = structureDepthGradient(shadowCoord.xyz);
      // Leave a fraction of a texel for curved walls where neighboring
      // facets do not lie on the receiver plane.
      vec2 depthPerTexel = abs(receiverGradient) / shadowMapSize;
      shadowCoord.z -= min(0.001, 0.35 * max(depthPerTexel.x, depthPerTexel.y));
    #endif
  `)
  .replace(
    /(#elif defined\( SHADOWMAP_TYPE_PCF_SOFT \))([\s\S]*?)(#elif defined\( SHADOWMAP_TYPE_VSM \))/,
    (_, start: string, kernel: string, end: string) =>
      start + kernel.replace(
        /texture2DCompare\( shadowMap, ([^\r\n]+?), shadowCoord\.z \)/g,
        'structureShadowCompare( shadowMap, $1, shadowCoord.xyz, receiverGradient )'
      ) + end
  );
