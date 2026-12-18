/** Проверяет выбор источников общей волны кладки и покрытия в песочнице. */
import { expect, it, vi } from 'vitest';
import { getTemplateBundle } from '@/assets/tileGeometry';
import type { BoardRoad } from '@/renderer3d/roads/boardRoads';
import type { RoadRenderSegment } from '@/renderer3d/roads/roadPlayback';
import { pickRoadWaveSources } from './roadAnimation';

const straight = [...getTemplateBundle('tile_RFRF')!.roadCurbs!.values()][0];
const site = (tileKey: string, visible = true): RoadRenderSegment => {
  const [col, row] = tileKey.split(',').map(Number);
  return { tileKey, featureId: 'road', col, row, rotation: 0, ports: [1, 7], segment: visible ? straight : { ...straight, blocks: [] } };
};
const road = (rootKey: string, segments: readonly RoadRenderSegment[]): BoardRoad => ({
  rootKey, segments, featureKeys: [], winners: [],
});

it('выбирает по одному тайлу на регион, пропускает пустые участки и обновляет выбор при повторе', () => {
  const roads = [
    road('first', [site('0,0'), site('0,0'), site('0,1'), site('0,2', false)]),
    road('second', [site('1,0'), site('1,1')]),
    road('empty', []),
  ];
  const random = vi.fn<() => number>().mockReturnValueOnce(0.55).mockReturnValueOnce(0)
    .mockReturnValueOnce(0).mockReturnValueOnce(0.99);
  const first = pickRoadWaveSources(roads, random);
  expect([...first]).toEqual([['first', '0,1'], ['second', '1,0']]);
  const replay = pickRoadWaveSources(roads, random);
  expect([...replay]).toEqual([['first', '0,0'], ['second', '1,1']]);
  expect(first.get('first')).toBe('0,1');
  expect(random).toHaveBeenCalledTimes(4);
});

it('выбирает источник для смены покрытия на дороге совсем без камней', () => {
  const sources = pickRoadWaveSources([road('short', [site('0,0', false), site('0,1', false)])], () => 0.9);
  expect(sources.get('short')).toBe('0,1');
});

it('не запрашивает случайное число, когда доска не содержит замкнутых дорог', () => {
  const random = vi.fn(() => 0.5);
  expect(pickRoadWaveSources([], random).size).toBe(0);
  expect(random).not.toHaveBeenCalled();
});
