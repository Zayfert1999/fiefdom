/** Геометрия отметки последнего хода для слоя маркеров доски. */
import { BufferGeometry, Color, Float32BufferAttribute, ShaderMaterial } from 'three';
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import type { PlacedTile } from '@fiefdom/shared/game/types';
import type { TileMeshData } from '@/geometry/tile/tileMesh';
import { rotateLocal } from '../board/boardMath';
import type { BoardFieldTerrain } from '../terrain/fieldTerrain';

const EDGE = TILE_SIZE / 2 - 5;
const LENGTH = 15;
const WIDTH = 2.6;
const BORDER = 0.7;
// Enough room for the outline and its antialiased edge.
const MIN = EDGE - LENGTH - BORDER - 1;
const MAX = EDGE + BORDER + 1;

function overlapsCornerAxis(a: number, b: number, c: number): boolean {
  const min = Math.min(a, b, c);
  const max = Math.max(a, b, c);
  return (min <= MAX && max >= MIN) || (min <= -MIN && max >= -MAX);
}

/** Copy the actual ground triangles under the four corners, including stitched relief. */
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
      // The corner mask is invariant under right-angle tile rotations.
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
      outline: { value: new Color('#302b23') },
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
      varying vec2 vLocal;

      float cornerDistance(vec2 p, float pad) {
        float outer = max(p.x, p.y) - (${EDGE.toFixed(2)} + pad);
        float end = ${(EDGE - LENGTH).toFixed(2)} - min(p.x, p.y) - pad;
        float inside = ${(EDGE - WIDTH).toFixed(2)} - max(p.x, p.y) - pad;
        return max(outer, max(end, inside));
      }

      void main() {
        vec2 p = abs(vLocal);
        float body = cornerDistance(p, 0.0);
        float edge = cornerDistance(p, ${BORDER.toFixed(2)});
        float aa = clamp(0.5 * fwidth(body), 0.02, 0.85);
        float ink = 1.0 - smoothstep(-aa, aa, body);
        float coverage = 1.0 - smoothstep(-aa, aa, edge);
        if (coverage < 0.003) discard;
        gl_FragColor = vec4(mix(outline, player, ink), coverage * mix(0.72, 0.91, ink));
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
