/** Геометрия отметки последнего хода для слоя маркеров доски. */
import { BufferGeometry, Color, Float32BufferAttribute, ShaderMaterial } from 'three';
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import type { PlacedTile } from '@fiefdom/shared/game/types';
import type { TileMeshData } from '@/geometry/tile/tileMesh';
import { rotateLocal } from '../board/boardMath';
import { RENDER_PARAMS } from '../config/renderParams';
import type { BoardFieldTerrain } from '../terrain/fieldTerrain';

const marker = RENDER_PARAMS.effects.lastTileMarker;
const EDGE = TILE_SIZE / 2 - marker.inset;
const END = EDGE - marker.length;
// Запас для контура и сглаживания его края.
const MIN = END - marker.borderWidth - 1;
const MAX = EDGE + marker.borderWidth + 1;

function overlapsCornerAxis(a: number, b: number, c: number): boolean {
  const min = Math.min(a, b, c);
  const max = Math.max(a, b, c);
  return (min <= MAX && max >= MIN) || (min <= -MIN && max >= -MAX);
}

/** Копирует треугольники земли под углами, включая сшитый рельеф. */
export function createLastTileMarkerGeometry(
  tile: PlacedTile,
  tileMesh: TileMeshData,
  terrain: BoardFieldTerrain
): BufferGeometry {
  const positions: number[] = [];
  function append(mesh: TileMeshData, centerX: number, centerZ: number, rotation: number) {
    const { indices, positions: source, normals } = mesh;
    for (let index = 0; index < indices.length; index += 3) {
      const a = indices[index] * 3;
      const b = indices[index + 1] * 3;
      const c = indices[index + 2] * 3;
      if (normals[a + 1] <= 0.01 || normals[b + 1] <= 0.01 || normals[c + 1] <= 0.01) continue;
      if (!overlapsCornerAxis(source[a] - centerX, source[b] - centerX, source[c] - centerX)
        || !overlapsCornerAxis(source[a + 2] - centerZ, source[b + 2] - centerZ, source[c + 2] - centerZ)) continue;
      // Угловая маска не меняется при поворотах тайла на прямой угол.
      for (const vertex of [a, b, c]) {
        const point = rotateLocal(source[vertex] - centerX, source[vertex + 2] - centerZ, rotation);
        positions.push(point.x, source[vertex + 1], point.y);
      }
    }
  }

  append(tileMesh, 0, 0, tile.rotation);
  for (const region of terrain.regions) append(region.mesh, tile.x * TILE_SIZE, tile.y * TILE_SIZE, 0);
  return new BufferGeometry().setAttribute('position', new Float32BufferAttribute(positions, 3));
}

export function createLastTileMarkerMaterial(color: string): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      player: { value: new Color(color) },
      outline: { value: new Color(marker.borderColor) },
      cornerEdge: { value: EDGE },
      cornerEnd: { value: END },
      cornerInside: { value: EDGE - marker.width },
      borderWidth: { value: marker.borderWidth },
      opacity: { value: marker.opacity },
      borderOpacity: { value: marker.borderOpacity },
    },
    vertexShader: /* glsl */ `
      varying vec2 vLocal;
      void main() {
        vLocal = position.xz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 player;
      uniform vec3 outline;
      uniform float cornerEdge;
      uniform float cornerEnd;
      uniform float cornerInside;
      uniform float borderWidth;
      uniform float opacity;
      uniform float borderOpacity;
      varying vec2 vLocal;

      float cornerDistance(vec2 p, float pad) {
        float outer = max(p.x, p.y) - (cornerEdge + pad);
        float end = cornerEnd - min(p.x, p.y) - pad;
        float inside = cornerInside - max(p.x, p.y) - pad;
        return max(outer, max(end, inside));
      }

      void main() {
        vec2 p = abs(vLocal);
        float body = cornerDistance(p, 0.0);
        float edge = cornerDistance(p, borderWidth);
        float aa = clamp(0.5 * fwidth(body), 0.02, 0.85);
        float ink = 1.0 - smoothstep(-aa, aa, body);
        float coverage = 1.0 - smoothstep(-aa, aa, edge);
        if (coverage < 0.003) discard;
        gl_FragColor = vec4(mix(outline, player, ink), coverage * mix(borderOpacity, opacity, ink));
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -3,
  });
}
