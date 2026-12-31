/** Проверяет игровые GLB флага и столбика с плоскими гранями, а также атрибуты Painterly. */
/// <reference types="node" />
import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { BoxGeometry, Color, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { PAINTERLY_PALETTE } from '@/theme/renderPalette';
import { prepareCityFlagModel, prepareRoadBollardModel } from './propModelRegistry';
import { prepareModel } from './modelLoader';
import { encodeModelHeight } from '../materials/heightShading';

it('нормализует составной GLB в общем пространстве и сохраняет вершинные цвета', () => {
  const scene = new Group();
  const material = new MeshStandardMaterial({ name: 'Stone' });
  const box = new BoxGeometry(1, 2, 1);
  box.setAttribute('color', new Float32BufferAttribute(new Float32Array(box.getAttribute('position').count * 3).fill(0.5), 3));
  const lower = new Mesh(box, material);
  const upper = new Mesh(box, material);
  upper.position.y = 3;
  upper.scale.y = 2;
  scene.add(lower, upper);
  const { geometry, metadata } = prepareModel(scene, { url: 'test.glb', slots: { Stone: 'stone' }, gradient: 'trees' });
  try {
    const { min, max } = metadata.bounds;
    expect([min[1], max[1]]).toEqual([-1, 5]);
    const surface = geometry.getAttribute('aPaintSurface');
    const positions = geometry.getAttribute('position');
    for (let i = 0; i < positions.count; i++) {
      expect(surface.getY(i)).toBeCloseTo(encodeModelHeight('trees', positions.getY(i), -1, 5));
    }
    expect(geometry.getAttribute('aPaintColor').getX(0)).toBeCloseTo(new Color(PAINTERLY_PALETTE.stone).r * 0.5);
    expect(encodeModelHeight('trees', 2, 2, 2)).toBe(0);
  } finally {
    box.dispose();
    material.dispose();
    geometry.dispose();
  }
});

it('готовит древко из дерева и полотно с закреплённой кромкой и белой основой', async () => {
  const file = await readFile(new URL('../../../public/models/city_flag.glb', import.meta.url));
  const { scene } = await new GLTFLoader().parseAsync(Uint8Array.from(file).buffer, '');
  const { pole, cloth, clothBounds } = prepareCityFlagModel(scene);
  try {
    expect(pole.boundingBox?.min.y).toBeCloseTo(0);
    expect(clothBounds.x).toBeCloseTo(pole.boundingBox!.max.x);
    expect(clothBounds.z).toBeGreaterThan(0);
    expect(clothBounds.w).toBeGreaterThan(0);
    const positions = cloth.getAttribute('position');
    const sections = new Set(Array.from({ length: positions.count }, (_, i) => positions.getX(i)));
    expect(sections.size).toBeGreaterThanOrEqual(5);
    for (const [geometry, hex, roughness] of [[pole, PAINTERLY_PALETTE.wood, 0.95], [cloth, '#ffffff', 1]] as const) {
      const expected = new Color(hex);
      const albedo = geometry.getAttribute('aPaintColor');
      const surface = geometry.getAttribute('aPaintSurface');
      expect(albedo.count).toBe(geometry.getAttribute('position').count);
      expect(albedo.getX(0)).toBeCloseTo(expected.r);
      expect(albedo.getY(0)).toBeCloseTo(expected.g);
      expect(albedo.getZ(0)).toBeCloseTo(expected.b);
      expect(surface.getX(0)).toBeCloseTo(roughness);
      expect(surface.getY(0)).toBe(0);
    }
  } finally {
    pole.dispose();
    cloth.dispose();
  }
});

it('проверяет прямоугольную форму, общий origin и положение цветной полосы столбика', async () => {
  const file = await readFile(new URL('../../../public/models/road_bollard.glb', import.meta.url));
  const { scene } = await new GLTFLoader().parseAsync(Uint8Array.from(file).buffer, '');
  const { stone, band, size } = prepareRoadBollardModel(scene);
  try {
    expect(size.x).toBeCloseTo(0.032, 6);
    expect(size.z).toBeCloseTo(size.x, 6);
    expect(size.y).toBeCloseTo(0.108, 6);
    expect(stone.boundingBox?.min.y).toBeCloseTo(0);
    expect(stone.boundingBox?.min.x).toBeCloseTo(-size.x / 2);
    expect(stone.boundingBox?.min.z).toBeCloseTo(-size.z / 2);
    expect(band.boundingBox?.min.y).toBeCloseTo(0.074, 6);
    expect(band.boundingBox?.max.y).toBeCloseTo(0.096, 6);
    const color = band.getAttribute('aPaintColor');
    expect([color.getX(0), color.getY(0), color.getZ(0)]).toEqual([1, 1, 1]);
    expect((stone.getAttribute('position').count + band.getAttribute('position').count) / 3).toBe(28);
    for (const part of [stone, band]) {
      const normal = part.getAttribute('normal');
      for (let i = 0; i < normal.count; i++) {
        const axes = [normal.getX(i), normal.getY(i), normal.getZ(i)].map(value => Math.abs(value));
        expect(axes.filter(value => value > 1e-6)).toHaveLength(1);
        expect(Math.max(...axes)).toBeCloseTo(1, 6);
      }
    }
  } finally {
    stone.dispose();
    band.dispose();
  }
});
