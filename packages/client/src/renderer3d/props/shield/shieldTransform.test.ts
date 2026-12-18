/** Проверяет готовый GLB, фасад щита и его проекцию в общей камере миниатюр. */
/// <reference types="node" />
import { readFile } from 'node:fs/promises';
import { Color, Euler, Group, Mesh, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { expect, it } from 'vitest';
import { resolveGameContent } from '@fiefdom/shared/content/resolveGameContent';
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import { PAINTERLY_PALETTE } from '@/theme/renderPalette';
import { RENDER_PARAMS } from '../../config/renderParams';
import { prepareModel } from '../../models/modelLoader';
import { tileModels } from '../../tiles/tileModelRegistry';
import { createThumbnailCamera } from '../../thumbnails/TileThumbnailRenderer';
import { TILE_THUMBNAIL_SIZE } from '../../thumbnails/thumbnailCache';
import { updateShieldTransform } from './shieldTransform';

it('показывает север сверху и оставляет одинаковый технический край на всех сторонах', () => {
  const camera = createThumbnailCamera();
  const northWest = new Vector3(-TILE_SIZE / 2, 0, -TILE_SIZE / 2).project(camera);
  const southEast = new Vector3(TILE_SIZE / 2, 18, TILE_SIZE / 2).project(camera);
  const edge = 1 - 4 / TILE_THUMBNAIL_SIZE;
  expect(northWest.x).toBeCloseTo(-edge);
  expect(northWest.y).toBeCloseTo(edge);
  expect(southEast.x).toBeCloseTo(edge);
  expect(southEast.y).toBeCloseTo(-edge);
});

it.each([0, 90, 180, 270])('компенсирует поворот тайла на %i° и сбрасывает перспективный масштаб', rotation => {
  const parent = new Group();
  const shield = new Mesh();
  parent.rotation.y = rotation * Math.PI / 180;
  parent.add(shield);

  const boardCamera = new PerspectiveCamera(38, 1, 0.1, 10_000);
  boardCamera.position.set(860, 670, -490);
  boardCamera.lookAt(0, 0, 0);
  updateShieldTransform(shield, boardCamera, 200, 0.15, false);
  const expected = boardCamera.getWorldQuaternion(new Quaternion()).multiply(new Quaternion().setFromEuler(new Euler(0.14, 0, 0)));
  expect(Math.abs(shield.getWorldQuaternion(new Quaternion()).dot(expected))).toBeCloseTo(1);
  expect(shield.scale.x).toBeCloseTo(TILE_SIZE * RENDER_PARAMS.props.shields.maxScale);

  const thumbnailCamera = createThumbnailCamera();
  updateShieldTransform(shield, thumbnailCamera, 256, 0.15, true);
  const normal = new Vector3(0, 0, 1).applyQuaternion(shield.getWorldQuaternion(new Quaternion()));
  expect(normal.toArray()).toEqual([expect.closeTo(0), expect.closeTo(1), expect.closeTo(0)]);
  expect(shield.scale.toArray()).toEqual([TILE_SIZE, TILE_SIZE, TILE_SIZE]);
});

it('располагает лицевую сторону GLB на +Z и вмещает реальные вершины щитов всех базовых шаблонов', async () => {
  const file = await readFile(new URL('../../../../public/models/shield.glb', import.meta.url));
  const { scene, animations } = await new GLTFLoader().parseAsync(Uint8Array.from(file).buffer, '');
  const { geometry, metadata: { bounds } } = prepareModel(scene, tileModels.shield);
  try {
    expect(animations).toHaveLength(0);
    for (const [axis, min] of bounds.min.entries()) {
      expect(bounds.max[axis]).toBeGreaterThan(min);
      // Выпуклость фасада может немного смещать центр габаритов относительно origin.
      expect(Math.abs((min + bounds.max[axis]) / 2)).toBeLessThan(0.005);
    }

    const positions = geometry.getAttribute('position');
    const normals = geometry.getAttribute('normal');
    const colors = geometry.getAttribute('aPaintColor');
    const blue = new Color(PAINTERLY_PALETTE.shield.face);
    let blueVertices = 0;
    for (let i = 0; i < positions.count; i++) {
      if (Math.abs(colors.getX(i) - blue.r) > 1e-5) continue;
      blueVertices++;
      expect(normals.getZ(i)).toBeGreaterThan(0.9);
      expect(positions.getZ(i)).toBeGreaterThan(0);
    }
    expect(blueVertices).toBeGreaterThan(0);

    const camera = createThumbnailCamera();
    const parent = new Group();
    const marker = new Mesh(geometry);
    parent.add(marker);
    const vertex = new Vector3();
    const tiles = resolveGameContent({ expansions: [] }).tiles;
    let spots = 0;
    for (const tile of tiles) {
      for (const feature of tile.features) {
        if (feature.type !== 'city' || !feature.shieldSpot) continue;
        spots++;
        marker.position.set(feature.shieldSpot.x, RENDER_PARAMS.props.shields.lift - bounds.min[1] * TILE_SIZE, feature.shieldSpot.y);
        updateShieldTransform(marker, camera, TILE_THUMBNAIL_SIZE, 0.15, true);
        marker.updateWorldMatrix(true, false);
        for (let i = 0; i < positions.count; i++) {
          vertex.fromBufferAttribute(positions, i).applyMatrix4(marker.matrixWorld);
          expect(Math.abs(vertex.x), tile.id).toBeLessThan(TILE_SIZE / 2);
          expect(Math.abs(vertex.z), tile.id).toBeLessThan(TILE_SIZE / 2);
        }
      }
    }
    expect(spots).toBeGreaterThan(0);
  } finally {
    geometry.dispose();
  }
});
