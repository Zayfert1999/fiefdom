import * as THREE from 'three';
import type { MeshSurface, TileMeshData } from '@/core/geometry/tileMesh';

export const PAINTERLY_PALETTE = {
  grass: '#718d50',
  cityEarth: '#8c704b',
  stone: '#ada58e',
  roof: '#a45b3d',
  road: '#c2b18b',
  houseWall: '#c6b99a',
  background: '#30352f',
} as const;

const paint = (hex: string, roughness: number, variation: number) => ({
  color: new THREE.Color(hex), roughness, variation,
});

const earth = paint(PAINTERLY_PALETTE.cityEarth, 1, 0.05);
const road = paint(PAINTERLY_PALETTE.road, 1, 0.03);
const stone = paint(PAINTERLY_PALETTE.stone, 0.95, 0.04);
const houseWall = paint(PAINTERLY_PALETTE.houseWall, 0.95, 0.04);
const roofs = [PAINTERLY_PALETTE.roof, '#995038', '#b16845', '#91513c'].map((hex) => paint(hex, 0.9, 0.06));
const tilePaint = {
  base: earth,
  field: paint(PAINTERLY_PALETTE.grass, 1, 0.08),
  road,
  plaza: road,
  city: earth,
  monastery: stone,
} satisfies Record<MeshSurface, ReturnType<typeof paint>>;

const attributesByMesh = new WeakMap<TileMeshData, Float32Array>();

/** Full linear albedo, roughness, and world-space variation amplitude. */
export function getPainterlyAttributes(mesh: TileMeshData): Float32Array {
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
      for (let i = part.firstVertex; i < part.firstVertex + part.vertexCount; i++) write(i, surface, shade, 0);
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
