/** Геометрия отметки последнего хода для слоя маркеров доски. */
import { BufferGeometry, Color, Float32BufferAttribute, ShaderMaterial } from 'three';
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import type { PlacedTile } from '@fiefdom/shared/game/types';
import type { TileMeshData } from '@/geometry/tile/tileMesh';
import { clamp01, easeOutCubic, lerp, rotateLocal } from '../board/boardMath';
import { RENDER_PARAMS } from '../config/renderParams';
import type { BoardFieldTerrain } from '../terrain/fieldTerrain';

const marker = RENDER_PARAMS.effects.lastTileMarker;
const MAX_EDGE_AA = 0.85;
const borderWidth = marker.innerBorder.width + marker.outerBorder.width;
const coveragePad = borderWidth + MAX_EDGE_AA;
const start = lastTileMarkerFrame(0);
const end = lastTileMarkerFrame(Infinity);
// Сумма отступа и длины линейна по progress, поэтому её крайние
// значения находятся на концах анимации. Охватываем обе маски целиком.
const MIN = TILE_SIZE / 2 - Math.max(start.inset + start.length, end.inset + end.length) - coveragePad;
const MAX = TILE_SIZE / 2 - Math.min(start.inset, end.inset) + coveragePad;
const WHITE = new Color(0xffffff);

export function lastTileMarkerFrame(elapsedMs: number) {
  const { animation, inset, length } = marker;
  const t = animation.enabled ? clamp01(elapsedMs / animation.durationMs) : 1;
  const progress = easeOutCubic(t);
  return {
    inset: inset + animation.startInsetOffset * (1 - progress),
    length: length * lerp(animation.startLengthFactor, 1, progress),
    opacity: easeOutCubic(t / animation.fadeFraction),
  };
}

export function setLastTileMarkerFrame(material: ShaderMaterial, elapsedMs: number): void {
  const frame = lastTileMarkerFrame(elapsedMs);
  const edge = TILE_SIZE / 2 - frame.inset;
  material.uniforms.cornerEdge.value = edge;
  material.uniforms.cornerEnd.value = edge - frame.length;
  material.uniforms.cornerInside.value = edge - marker.width;
  material.uniforms.revealOpacity.value = frame.opacity;
}

export function setLastTileMarkerColor(material: ShaderMaterial, color: string): void {
  const core: Color = material.uniforms.player.value;
  core.set(color).convertLinearToSRGB().lerp(WHITE, marker.colorLighten).convertSRGBToLinear();
}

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

export function createLastTileMarkerMaterial(color = '#ffffff'): ShaderMaterial {
  const material = new ShaderMaterial({
    uniforms: {
      player: { value: new Color() },
      innerColor: { value: new Color(marker.innerBorder.color) },
      outerColor: { value: new Color(marker.outerBorder.color) },
      cornerEdge: { value: 0 },
      cornerEnd: { value: 0 },
      cornerInside: { value: 0 },
      innerWidth: { value: marker.innerBorder.width },
      borderWidth: { value: borderWidth },
      opacity: { value: marker.opacity },
      innerOpacity: { value: marker.innerBorder.opacity },
      outerOpacity: { value: marker.outerBorder.opacity },
      revealOpacity: { value: 1 },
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
      uniform vec3 innerColor;
      uniform vec3 outerColor;
      uniform float cornerEdge;
      uniform float cornerEnd;
      uniform float cornerInside;
      uniform float innerWidth;
      uniform float borderWidth;
      uniform float opacity;
      uniform float innerOpacity;
      uniform float outerOpacity;
      uniform float revealOpacity;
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
        float aa = clamp(0.5 * fwidth(body), 0.02, ${MAX_EDGE_AA});
        float core = 1.0 - smoothstep(-aa, aa, body);
        float inner = 1.0 - smoothstep(-aa, aa, cornerDistance(p, innerWidth));
        float outer = 1.0 - smoothstep(-aa, aa, cornerDistance(p, borderWidth));
        vec3 weights = vec3(core * opacity, (inner - core) * innerOpacity, (outer - inner) * outerOpacity);
        float alpha = weights.x + weights.y + weights.z;
        if (alpha * revealOpacity < 0.003) discard;
        vec3 color = (player * weights.x + innerColor * weights.y + outerColor * weights.z) / alpha;
        gl_FragColor = vec4(color, alpha * revealOpacity);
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
  setLastTileMarkerColor(material, color);
  setLastTileMarkerFrame(material, Infinity);
  return material;
}
