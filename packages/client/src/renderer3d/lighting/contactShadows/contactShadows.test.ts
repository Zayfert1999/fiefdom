/** Проверяет универсальную опору и проекцию на реальные грани поверхности. */
import { describe, expect, it } from 'vitest';
import { BufferGeometry, Float32BufferAttribute, Matrix4, BoxGeometry } from 'three';
import type { TileMeshData } from '@/geometry/tile/tileMesh';
import { getUnitFootprint } from './unitFootprint';
import { projectContactShadow } from './contactProjection';
import { unitContactSurface } from './unitContactSurface';

describe('опора фигуры', () => {
  it('учитывает пересечения рёбер, смещённый origin и постоянный масштаб', () => {
    const model = new BufferGeometry().setAttribute('position', new Float32BufferAttribute([
      1, 0, 3, 5, 0, 3, 1, 0, 7,
      1, 0, 3, 5, 0, 3, 13, 10, 15,
    ], 3));
    const transform = new Matrix4().makeScale(2, 1, 3);
    const footprint = getUnitFootprint(model, transform, 0.5);
    expect(footprint).toEqual({ width: 16, depth: 18, centerX: 10, centerZ: 18, baseY: 0 });
    expect(getUnitFootprint(model, transform.clone(), 0.5)).toBe(footprint);
    expect(getUnitFootprint(model, transform, 0.15)?.width).toBeCloseTo(10.4);
  });

  it('использует одну геометрию в стоящей и лежащей позах', () => {
    const model = new BoxGeometry(4, 18, 7).translate(1, 9, 0);
    const stand = getUnitFootprint(model, new Matrix4(), 0.15);
    const lie = getUnitFootprint(model, new Matrix4().makeRotationX(-Math.PI / 2).setPosition(0, 3.5, 9), 0.15);
    expect(stand).toEqual({ width: 4, depth: 7, centerX: 1, centerZ: 0, baseY: 0 });
    expect(lie?.width).toBe(4);
    expect(lie?.depth).toBeCloseTo(18);
    expect(lie?.baseY).toBeCloseTo(0);
  });

  it('использует полный габарит для вырожденной полосы и пропускает некорректную модель', () => {
    const flat = new BoxGeometry(4, 0, 8);
    expect(getUnitFootprint(flat, new Matrix4(), 0.15)?.depth).toBe(8);
    const line = new BoxGeometry(0, 10, 0);
    expect(getUnitFootprint(line, new Matrix4(), 0.15)).toBeNull();
    const bad = new BufferGeometry().setAttribute('position', new Float32BufferAttribute([NaN, 0, 0], 3));
    expect(getUnitFootprint(bad, new Matrix4(), 0.15)).toBeNull();
  });
});

function slope(height: number): TileMeshData {
  return {
    positions: new Float32Array([
      -5, height, -5, -5, height, 5, 5, height + 2, -5,
      -5, height + 5, -5, -5, height + 5, 5, 5, height + 5, -5,
      -5, height, -5, -5, height + 1, -5, -5, height, 5,
    ]),
    normals: new Float32Array(Array.from({ length: 9 }, () => [0, 1, 0]).flat()),
    indices: new Uint32Array([0, 1, 2, 0, 1, 2, 0, 2, 1, 6, 7, 8, 3, 4, 5]),
    groups: [{ surface: 'field', featureId: 'field', start: 0, count: 12 },
      { surface: 'base', featureId: '', start: 12, count: 3 }],
    stats: { vertices: 9, triangles: 5, topTriangles: 2, wallQuads: 1, maxTopDeviation: 0, skippedBoundaryEdges: 0 },
  };
}

describe('проекция', () => {
  const footprint = { width: 4, depth: 8, centerX: 0, centerZ: 0, baseY: 0 };
  const config = { widthScale: 1.35, depthScale: 1.35, liftScale: 1.4 };

  it('сохраняет наклон и учитывает поворот тайла и произвольный поворот эллипса', () => {
    const surface = unitContactSurface(slope(7), undefined, 'field', 'field', 1, 2, 90)!;
    const angle = Math.PI / 3;
    const result = projectContactShadow(surface, { x: 101, y: 8, z: 199, yaw: angle }, footprint, config)!;
    expect(result.positions.length).toBe(9);
    expect(result.positions[1]).toBe(-1);
    expect(result.positions[7]).toBe(1);
    expect(result.coordinates[0]).toBeCloseTo(
      (Math.cos(angle) * result.positions[0] - Math.sin(angle) * result.positions[2]) / 2.7,
    );
    expect(result.coordinates[1]).toBeCloseTo(
      (Math.sin(angle) * result.positions[0] + Math.cos(angle) * result.positions[2]) / 5.4,
    );
  });

  it('перепроецирует на заменённый регион и пропускает удалённую по высоте опору', () => {
    const project = (mesh: TileMeshData, y: number) => projectContactShadow(
      unitContactSurface(undefined, mesh, 'field', 'field', 0, 0, 0)!,
      { x: -1, y, z: -1, yaw: Math.PI / 2 }, footprint, config,
    );
    expect(project(slope(7), 8)?.positions[1]).toBe(-1);
    expect(project(slope(8), 8)?.positions[1]).toBe(0);
    expect(project(slope(7), 28)).toBeNull();
  });
});
