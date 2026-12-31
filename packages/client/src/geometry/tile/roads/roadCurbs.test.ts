/** Проверяет сечения и нормали камней на дорожных шаблонах, швах и поперечниках перекрёстков. */
import { describe, expect, it } from 'vitest';
import { getTileDefinition, getTileDefinitions } from '@fiefdom/shared/content/tileData';
import { GEOMETRY_PARAMS } from '../../config/loadedGeometryParams';
import { getTileBundle } from '../../cache/geometryBundleCache';
import { monasteryModel } from '../../monasteryModel.fixture';
import { tileToWorld } from '../../regions/regionStitch';
import { buildCurbMesh, type CurbBlock } from './roadCurbs';

const tile = (id: string, seed = 'curbs') => ({ ...getTileDefinition(id)!, geometrySeed: seed });
const get = (id: string, seed?: string) => getTileBundle(tile(id, seed), GEOMETRY_PARAMS, monasteryModel);
const makeMesh = (blocks: readonly CurbBlock[]) =>
  buildCurbMesh(blocks.map(block => ({ block, col: 0, row: 0, rotation: 0 })), (_, point) => point).mesh;

describe('каменные бордюры', () => {
  it('строит для всех дорожных шаблонов объёмные камни с корректными треугольниками', () => {
    const roadTiles = getTileDefinitions().filter(tile => tile.features.some(feature => feature.type === 'road'));
    for (const { id } of roadTiles) {
      for (const seed of ['curbs', 'short', 'curve', 'long']) {
        const bundle = get(id, seed);
        const blocks = [...bundle.roadCurbs!.values()].flatMap(segment => segment.blocks);
        expect(blocks.length, `${id}:${seed}`).toBeGreaterThan(0);
        for (const mesh of [makeMesh(blocks), bundle.mesh.junctionCurbs]) {
          if (!mesh) continue;
          expect(mesh.positions.every(Number.isFinite)).toBe(true);
          expect(mesh.normals.every(Number.isFinite)).toBe(true);
          expect(mesh.normals.some((value, i) => i % 3 === 1 && value > 0.99)).toBe(true);
          for (const { firstVertex, vertexCount } of mesh.paintParts ?? []) {
            const levels = new Set<number>();
            let flat = true;
            for (let vertex = firstVertex; vertex < firstVertex + vertexCount; vertex++) {
              const y = vertex * 3 + 1;
              levels.add(mesh.positions[y]);
              flat &&= mesh.normals[y] === 0 || Math.abs(mesh.normals[y]) === 1;
            }
            expect(flat && levels.size === 2, `${id}:${seed} block ${firstVertex}`).toBe(true);
          }
          let minArea = Infinity;
          const point = (index: number) => mesh.positions.subarray(index * 3, index * 3 + 3);
          for (let i = 0; i < mesh.indices.length; i += 3) {
            const a = point(mesh.indices[i]), b = point(mesh.indices[i + 1]), c = point(mesh.indices[i + 2]);
            const [x, y, z] = b.map((value, axis) => value - a[axis]);
            const [u, v, w] = c.map((value, axis) => value - a[axis]);
            minArea = Math.min(minArea, Math.hypot(y * w - z * v, z * u - x * w, x * v - y * u));
          }
          expect(minArea, `${id}:${seed}`).toBeGreaterThan(1e-7);
        }
      }
    }
  });

  it('не кладёт блоки поперёк подходов на трёх- и четырёхсторонних перекрёстках', () => {
    for (const id of ['tile_CRRR', 'tile_FRRR', 'tile_RRRR']) {
      const { mesh, geometry, roadCurbs } = get(id);
      expect(mesh.junctionCurbs?.stats.triangles).toBeGreaterThan(0);
      expect(roadCurbs?.size).toBeGreaterThanOrEqual(3);
      for (const { cuts } of geometry.decorations.junctions) for (const cut of cuts) {
        const { left, right } = geometry.tessellation.lines.get(cut.roadId)!;
        const a = left[cut.index], b = right[cut.index];
        const center = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        const positions = mesh.junctionCurbs!.positions;
        let distance = Infinity;
        for (let i = 0; i < positions.length; i += 3) {
          distance = Math.min(distance, Math.hypot(positions[i] - center[0], positions[i + 2] - center[1]));
        }
        expect(distance).toBeGreaterThan(Math.hypot(a[0] - b[0], a[1] - b[1]) * 0.25);
      }
    }
  });

  it('сохраняет зазор на границе тайлов при поворотах и повторной генерации с тем же зерном', () => {
    const getBlocks = (seed: string) => [...get('tile_RFRF', seed).roadCurbs!.values()][0].blocks;
    const blocks = getBlocks('first');
    const neighbor = getBlocks('second');
    expect(makeMesh(blocks)).toEqual(makeMesh(getBlocks('first')));
    expect(makeMesh(blocks).positions).not.toEqual(makeMesh(neighbor).positions);
    for (const [rotation, col, row] of [[0, 0, 1], [90, -1, 0], [180, 0, -1], [270, 1, 0]]) {
      const end = blocks.filter(block => block.center[1] > 35);
      const start = neighbor.filter(block => block.center[1] < -35);
      for (const side of [0, 1]) {
        const reach = (items: typeof blocks, x: number, y: number) => items.filter(block => block.side === side)
          .flatMap(block => block.sections
          .map(({ point }) => {
            const [wx, wz] = tileToWorld(x, y, rotation, ...point);
            return wx * col + wz * row;
          }));
        const gap = Math.min(...reach(start, col, row)) - Math.max(...reach(end, 0, 0));
        expect(gap).toBeCloseTo(GEOMETRY_PARAMS.shapes.road.width * GEOMETRY_PARAMS.roadCurbs.gapRatio, 2);
      }
    }
  });
});
