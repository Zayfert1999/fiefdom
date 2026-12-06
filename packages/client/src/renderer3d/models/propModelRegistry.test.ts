/** Проверяет контракт игрового GLB флага и атрибуты для рендера Painterly. */
/// <reference types="node" />
import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { Color } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { PAINTERLY_PALETTE } from '@/theme/renderPalette';
import { prepareCityFlagModel } from './propModelRegistry';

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
