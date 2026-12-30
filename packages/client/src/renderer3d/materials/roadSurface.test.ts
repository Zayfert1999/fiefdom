/** Проверяет палитру и независимость состояния покрытия при общей геометрии. */
import { expect, it } from 'vitest';
import { Color } from 'three';
import { getTemplateBundle } from '@/assets/tileGeometry';
import { PAINTERLY_PALETTE } from '@/theme/renderPalette';
import { encodeRoadState, getRoadVertexData } from './roadSurface';
import { getSurfaceAttributes } from './surfaceAttributes';
import { roadSurfaceStates } from '../roads/roadPlayback';

it('пишет грунтовый цвет только дорогам, а площади сразу получают цвет тракта', () => {
  const { mesh, roadCurbs } = getTemplateBundle('tile_RRRR')!;
  const data = getRoadVertexData(mesh, roadCurbs)!;
  const colors = getSurfaceAttributes(mesh);
  for (const { surface, start } of mesh.groups) {
    if (surface !== 'road' && surface !== 'junction') continue;
    const vertex = mesh.indices[start];
    const hex = surface === 'road' ? PAINTERLY_PALETTE.roadUnfinished : PAINTERLY_PALETTE.roadCompleted;
    expect(new Color().fromArray(colors, vertex * 5).getHexString()).toBe(hex.slice(1));
    expect(Boolean(data.coordinates[vertex * 2])).toBe(surface === 'road');
  }
  expect(data.slots).toHaveLength(4);
});

it('состояния двух фич и экземпляров читаются отдельно от общего массива вершин', () => {
  const { mesh, roadCurbs } = getTemplateBundle('tile_RRRR')!;
  const data = getRoadVertexData(mesh, roadCurbs)!;
  const positions = data.coordinates.slice();
  const [featureId, other] = data.slots;
  const states = roadSurfaceStates([{ segments: [{
    featureId, tileKey: '0,0', col: 0, row: 0, rotation: 0, ports: [], segment: roadCurbs!.get(featureId)!,
  }] }], true);
  expect(encodeRoadState(states.get(`0,0:${featureId}`))[3]).toBe(-2);
  expect(encodeRoadState(states.get(`0,0:${other}`))[3]).toBe(-1);
  expect(encodeRoadState(states.get(`0,1:${featureId}`))[3]).toBe(-1);
  expect(getRoadVertexData(mesh, roadCurbs)).toBe(data);
  expect(data.coordinates).toEqual(positions);
});
