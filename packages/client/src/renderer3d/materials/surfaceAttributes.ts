/** Переводит палитру Painterly в атрибуты мешей тайлов, сооружений, пропсов и щитов. */
import * as THREE from 'three';
import type { MeshSurface, TileMeshData } from '@/geometry/tile/tileMesh';
import { PAINTERLY_PALETTE, PAINTERLY_TILE_COLORS } from '../../theme/renderPalette';
import { encodeModelHeight } from './heightShading';

const paint = (hex: string, roughness: number, variation: number) => ({
  color: new THREE.Color(hex), roughness, variation,
});

const stone = paint(PAINTERLY_PALETTE.stone, 0.95, 0.04);
const houseWall = paint(PAINTERLY_PALETTE.houseWall, 0.95, 0.04);
const roofs = [PAINTERLY_PALETTE.roof, ...PAINTERLY_PALETTE.roofVariants].map((hex) => paint(hex, 0.9, 0.06));
export const structureFinishes = {
  water: paint(PAINTERLY_PALETTE.water, 0.95, 0),
  cloth: paint('#ffffff', 1, 0),
  wood: paint(PAINTERLY_PALETTE.wood, 0.95, 0),
  foliage: paint(PAINTERLY_PALETTE.foliage, 0.95, 0),
  conifer: paint(PAINTERLY_PALETTE.conifer, 0.95, 0),
  lightWood: paint(PAINTERLY_PALETTE.lightWood, 0.95, 0),
  shieldFace: paint(PAINTERLY_PALETTE.shield.face, 0.95, 0),
  shieldRim: paint(PAINTERLY_PALETTE.shield.rim, 0.95, 0),
  gardenViolet: paint('#a075c3', 1, 0),
  gardenGold: paint('#e0b449', 1, 0),
  gardenCream: paint('#ffe3b5', 1, 0),
  gardenRed: paint('#ca6053', 1, 0),
  gardenPath: paint('#b49a73', 1, 0),
  stone, houseWall, roof: roofs[0], recess: paint(PAINTERLY_PALETTE.recess, 1, 0),
};

const tilePaint = {
  base: paint(PAINTERLY_TILE_COLORS.base, 1, 0.05),
  field: paint(PAINTERLY_TILE_COLORS.field, 1, 0.08),
  road: paint(PAINTERLY_TILE_COLORS.road, 1, 0.03),
  junction: paint(PAINTERLY_TILE_COLORS.junction, 1, 0.03),
  city: paint(PAINTERLY_TILE_COLORS.city, 1, 0.05),
  monastery: paint(PAINTERLY_TILE_COLORS.field, 1, 0.08),
} satisfies Record<MeshSurface, ReturnType<typeof paint>>;

const attributesByMesh = new WeakMap<TileMeshData, Float32Array>();

/** Линейный цвет, шероховатость и амплитуда вариативности в мировых координатах. */
export function getSurfaceAttributes(mesh: TileMeshData): Float32Array {
  const cached = attributesByMesh.get(mesh);
  if (cached) return cached;

  const values = new Float32Array(mesh.positions.length / 3 * 5);
  function write(vertex: number, surface: ReturnType<typeof paint>, shade: number, noise: number) {
    const offset = vertex * 5;
    values[offset] = surface.color.r * shade;
    values[offset + 1] = surface.color.g * shade;
    values[offset + 2] = surface.color.b * shade;
    values[offset + 3] = surface.roughness;
    values[offset + 4] = noise;
  }

  if (mesh.paintParts) {
    for (const part of mesh.paintParts) {
      const seed = hash(part.seed);
      const surface = part.surface === 'roof' ? roofs[seed % roofs.length] : part.surface === 'houseWall' ? houseWall : stone;
      const shade = 1 + (seed / 0xffffffff * 2 - 1) * surface.variation;
      const end = part.firstVertex + part.vertexCount;
      let min = Infinity;
      let max = -Infinity;
      for (let i = part.firstVertex; i < end; i++) {
        const y = mesh.positions[i * 3 + 1];
        min = Math.min(min, y);
        max = Math.max(max, y);
      }
      const kind = part.surface === 'roof' ? 'roofs' : part.surface === 'houseWall' ? 'buildings' : part.stoneKind ?? 'roadProps';
      for (let i = part.firstVertex; i < end; i++) {
        write(i, surface, shade, encodeModelHeight(kind, mesh.positions[i * 3 + 1], min, max));
      }
    }
  } else {
    for (const group of mesh.groups) {
      const surface = tilePaint[group.surface];
      for (let i = group.start; i < group.start + group.count; i++) {
        write(mesh.indices[i], surface, 1, surface.variation);
      }
    }
  }

  attributesByMesh.set(mesh, values);
  return values;
}

function hash(seed: string): number {
  let value = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    value = Math.imul(value ^ seed.charCodeAt(i), 16777619);
  }
  value ^= value >>> 16;
  return value >>> 0;
}
