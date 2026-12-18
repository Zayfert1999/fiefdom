/** Проверки расчёта отметки последнего поставленного тайла. */
import { describe, expect, it } from 'vitest';
import type { PlacedTile } from '@fiefdom/shared/game/types';
import type { TileMeshData } from '@/geometry/tile/tileMesh';
import { createLastTileMarkerGeometry } from './lastTileMarker';

function mesh(positions: number[], up: number[]): TileMeshData {
  return {
    positions: Float32Array.from(positions),
    normals: Float32Array.from(up.flatMap((y) => [0, y, 0])),
    indices: Uint32Array.from(up, (_, i) => i),
    groups: [],
    stats: { vertices: up.length, triangles: up.length / 3, topTriangles: 0, wallQuads: 0, maxTopDeviation: 0, skippedBoundaryEdges: 0 },
  };
}

describe('last tile marker', () => {
  it('follows rotated tile tops and stitched field heights, ignoring vertical walls', () => {
    const tile: PlacedTile = { templateId: 'test', x: 2, y: -1, rotation: 90, features: [], derivedPorts: [] };
    const ground = mesh([
      35, 6, 36, 44, 6, 36, 35, 6, 44,
      43, 2, 40, 43, 6, 40, 43, 6, 42,
    ], [1, 1, 1, 0, 0, 0]);
    const hills = mesh([233, 7, -144, 244, 8, -142, 232, 8.5, -131], [1, 1, 1]);
    const geometry = createLastTileMarkerGeometry(tile, ground, {
      tiles: [], regions: [{ id: 'field', featureKeys: [], signature: 'field', mesh: hills }],
    });

    expect(Array.from(geometry.getAttribute('position').array)).toEqual([
      -36, 6, 35, -36, 6, 44, -44, 6, 35,
      33, 7, -44, 44, 8, -42, 32, 8.5, -31,
    ]);
    geometry.dispose();
  });
});
