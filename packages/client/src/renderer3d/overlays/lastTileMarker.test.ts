/** Проверки расчёта отметки последнего поставленного тайла. */
import { describe, expect, it, vi } from 'vitest';
import type { PlacedTile } from '@fiefdom/shared/game/types';
import type { TileMeshData } from '@/geometry/tile/tileMesh';
import { createLastTileMarkerGeometry, lastTileMarkerFrame } from './lastTileMarker';
import { RENDER_PARAMS } from '../config/renderParams';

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
  it.each([
    [-1, 10, 12.6, 0],
    [0, 10, 12.6, 0],
    [65, 6.53125, 15.721875, 0.9122085],
    [130, 4.75, 17.325, 1],
    [195, 4.09375, 17.915625, 1],
    [260, 4, 18, 1],
    [520, 4, 18, 1],
  ])('раскрывает уголки и ограничивает прогресс при %d мс', (time, inset, length, opacity) => {
    const frame = lastTileMarkerFrame(time);
    expect(frame.inset).toBeCloseTo(inset);
    expect(frame.length).toBeCloseTo(length);
    expect(frame.opacity).toBeCloseTo(opacity);
  });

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

  it('покрывает начальные и конечные уголки с обеими обводками при изменённых параметрах', async () => {
    const source = structuredClone(RENDER_PARAMS);
    Object.assign(source.effects.lastTileMarker, {
      inset: 9.125, length: 20.25, width: 3.125, opacity: 0.5, colorLighten: 0.25,
      innerBorder: { width: 0.875, color: '#123456', opacity: 0.25 },
      outerBorder: { width: 0.5, color: '#654321', opacity: 0.75 },
      animation: { ...source.effects.lastTileMarker.animation, startInsetOffset: 10, startLengthFactor: 0.8 },
    });
    vi.resetModules();
    vi.doMock('../config/renderParams.json', () => ({ default: source }));
    try {
      const { createLastTileMarkerGeometry, createLastTileMarkerMaterial, setLastTileMarkerFrame } = await import('./lastTileMarker');
      const tile: PlacedTile = { templateId: 'test', x: 0, y: 0, rotation: 0, features: [], derivedPorts: [] };
      const ground = mesh([
        21, 6, 21, 22, 6, 21, 21, 6, 22,
        13, 7, 30, 14, 8, 30, 13, 9, 31,
        42.8, 6, 42, 43, 6, 42, 43, 6, 43,
        44, 6, 44, 45, 6, 44, 44, 6, 45,
      ], Array(12).fill(1));
      const geometry = createLastTileMarkerGeometry(tile, ground, { tiles: [], regions: [] });
      const material = createLastTileMarkerMaterial('#000000');
      expect(Array.from(geometry.getAttribute('position').array)).toEqual(Array.from(ground.positions.slice(0, 27)));
      expect(material.uniforms).toMatchObject({
        cornerEdge: { value: 40.875 },
        cornerEnd: { value: 20.625 },
        cornerInside: { value: 37.75 },
        innerWidth: { value: 0.875 },
        borderWidth: { value: 1.375 },
        opacity: { value: 0.5 },
        innerOpacity: { value: 0.25 },
        outerOpacity: { value: 0.75 },
      });
      expect(material.uniforms.innerColor.value.getHexString()).toBe('123456');
      expect(material.uniforms.outerColor.value.getHexString()).toBe('654321');
      expect(material.uniforms.player.value.getHexString()).toBe('404040');
      setLastTileMarkerFrame(material, 0);
      expect(material.uniforms.cornerEdge.value).toBe(30.875);
      expect(material.uniforms.cornerInside.value).toBe(27.75);
      expect(material.uniforms.revealOpacity.value).toBe(0);
      material.dispose();
      geometry.dispose();
    } finally {
      vi.doUnmock('../config/renderParams.json');
      vi.resetModules();
    }
  });

  it('отключённое раскрытие сразу возвращает конечный кадр', async () => {
    const source = structuredClone(RENDER_PARAMS);
    source.effects.lastTileMarker.animation.enabled = false;
    source.effects.lastTileMarker.animation.durationMs = 0;
    vi.resetModules();
    vi.doMock('../config/renderParams.json', () => ({ default: source }));
    try {
      const { lastTileMarkerFrame } = await import('./lastTileMarker');
      expect(lastTileMarkerFrame(0)).toEqual({ inset: 4, length: 18, opacity: 1 });
    } finally {
      vi.doUnmock('../config/renderParams.json');
      vi.resetModules();
    }
  });
});
