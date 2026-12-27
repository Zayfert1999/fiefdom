/** Проверяет реальный GLB мипла, опору и кеш загрузки. */
/// <reference types="node" />
import { readFile } from 'node:fs/promises';
import { Box3, Euler, Matrix4, Mesh, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { expect, it, vi } from 'vitest';
import { logger } from '@/utils/logger';
import * as modelLoader from '../../models/modelLoader';
import { getUnitModel, loadMeepleGeometry, lyingMeepleOffset, prepareMeepleGeometry } from './meepleGeometry';
import { MEEPLE_HEIGHT, MEEPLE_HIT_RADIUS } from './MeepleModel';

async function readFigure(name: 'meeple' | 'abbot' = 'meeple') {
  const file = await readFile(new URL(`../../../../public/models/${name}.glb`, import.meta.url));
  return new GLTFLoader().parseAsync(Uint8Array.from(file).buffer, '');
}

it('проверяет один статический меш, 380 треугольников и опору мипла из игрового GLB', async () => {
  const { scene, animations } = await readFigure();
  const meshes: Mesh[] = [];
  scene.traverse(node => { if (node instanceof Mesh) meshes.push(node); });
  expect(meshes).toHaveLength(1);
  expect(animations).toHaveLength(0);
  const material = meshes[0].material;
  expect(Array.isArray(material)).toBe(false);
  const dispose = vi.spyOn(Array.isArray(material) ? material[0] : material, 'dispose');
  const geometry = prepareMeepleGeometry(scene);
  try {
    expect(dispose).toHaveBeenCalledOnce();
    expect(geometry).toBe(meshes[0].geometry);
    expect((geometry.index?.count ?? geometry.getAttribute('position').count) / 3).toBe(380);
    const bounds = geometry.boundingBox!;
    const size = bounds.getSize(new Vector3());
    expect(size.x).toBeCloseTo(23.1551, 2);
    expect(size.y).toBeCloseTo(MEEPLE_HEIGHT, 2);
    expect(size.z).toBeCloseTo(8.2, 2);
    expect(bounds.min.y).toBeCloseTo(0, 3);
    expect(bounds.min.x + bounds.max.x).toBeCloseTo(0, 3);
    expect(bounds.min.z).toBeCloseTo(-4.1, 3);
    expect(bounds.max.z).toBeCloseTo(4.1, 3);
    expect(geometry.boundingSphere?.radius).toBeGreaterThan(0);
    const offset = lyingMeepleOffset(bounds);
    const transform = new Matrix4().makeRotationFromEuler(new Euler(-Math.PI / 2, 0, 0));
    transform.setPosition(...offset);
    const lying = new Box3().copy(bounds).applyMatrix4(transform);
    expect(lying.min.y).toBeCloseTo(0, 3);
    expect(lying.min.z + lying.max.z).toBeCloseTo(0, 3);
    expect(new Vector3(0, bounds.max.y, 0).applyMatrix4(transform).z).toBeLessThan(0);
    const position = geometry.getAttribute('position');
    let footprint = 0;
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i);
      footprint = Math.max(footprint, Math.hypot(x, position.getZ(i)), Math.hypot(x, position.getY(i) - offset[2]));
    }
    expect(MEEPLE_HIT_RADIUS * Math.cos(Math.PI / 12)).toBeGreaterThan(footprint);
  } finally {
    geometry.dispose();
  }
});

it('использует отдельный GLB аббата с той же высотой и опорой, что у мипла', async () => {
  const { scene, animations } = await readFigure('abbot');
  const model = getUnitModel('abbot');
  const load = vi.spyOn(modelLoader, 'loadModelScene').mockResolvedValueOnce(scene);
  try {
    const request = model.load();
    expect(model.load()).toBe(request);
    const geometry = await request;
    expect(geometry).toBeDefined();
    expect(geometry).not.toBe(getUnitModel('meeple').getSnapshot());
    expect(model.getSnapshot()).toBe(geometry);
    expect(load).toHaveBeenCalledExactlyOnceWith({ url: expect.stringMatching(/\/models\/abbot\.glb$/) });
    expect(animations).toHaveLength(0);
    const bounds = geometry!.boundingBox!;
    expect(bounds.min.y).toBeCloseTo(0, 3);
    expect(bounds.max.y).toBeCloseTo(MEEPLE_HEIGHT, 3);
    expect(bounds.min.x + bounds.max.x).toBeCloseTo(0, 3);
    expect(bounds.min.z + bounds.max.z).toBeCloseTo(0, 3);
  } finally {
    load.mockRestore();
  }
});

it('разделяет запрос и геометрию, а после сбоя разрешает новую попытку', async () => {
  const { scene } = await readFigure();
  const load = vi.spyOn(modelLoader, 'loadModelScene')
    .mockRejectedValueOnce(new Error('404'))
    .mockResolvedValueOnce(scene);
  const log = vi.spyOn(logger, 'error').mockImplementation(() => {});
  try {
    const failed = loadMeepleGeometry();
    expect(loadMeepleGeometry()).toBe(failed);
    expect(await failed).toBeUndefined();
    expect(log).toHaveBeenCalledOnce();
    expect(log.mock.calls[0][3]).toMatchObject({ fields: { url: expect.stringMatching(/\/models\/meeple\.glb$/) } });

    const retried = loadMeepleGeometry();
    expect(loadMeepleGeometry()).toBe(retried);
    const geometry = await retried;
    expect(geometry).toBeDefined();
    expect(await loadMeepleGeometry()).toBe(geometry);
    expect(load).toHaveBeenCalledTimes(2);
  } finally {
    load.mockRestore();
    log.mockRestore();
  }
});
