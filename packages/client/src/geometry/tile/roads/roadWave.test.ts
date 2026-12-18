/** Проверяет взвешенную волну на цепочке, кольце и нескольких источниках. */
import { describe, expect, it } from 'vitest';
import type { Point } from '@fiefdom/shared/geometry/types';
import { roadWaveDistances, type RoadWaveSegment } from './roadWave';

const endsByPort: Record<number, Point> = { 1: [0, -50], 4: [50, 0], 7: [0, 50], 10: [-50, 0] };
const segment = (col: number, row: number, ports: number[], length: number, rotation = 0): RoadWaveSegment => ({
  tileKey: `${col},${row}`, col, row, rotation, ports,
  segment: { ends: [endsByPort[ports[0]], endsByPort[ports[1]] ?? [0, 0]], length, blocks: [], width: 20 },
});

describe('волна вдоль дорожного региона', () => {
  it('идёт в обе стороны источника и учитывает физическую длину изгиба', () => {
    const road = [segment(0, -1, [7], 40), segment(0, 0, [1, 7], 110), segment(0, 1, [1], 35)];
    const distance = roadWaveDistances(road, '0,0');
    expect(distance(1, 55)).toBe(0);
    expect(distance(0, 25)).toBe(80);
    expect(distance(2, 25)).toBe(80);
  });

  it('выбирает короткий путь в кольце и поворачивает концы в порты доски', () => {
    const road = [
      segment(0, 0, [4, 7], 70),
      { ...segment(1, 0, [10, 7], 75, 90), segment: { ...segment(0, 0, [7, 4], 75).segment } },
      segment(1, 1, [1, 10], 90),
      segment(0, 1, [4, 1], 55),
    ];
    const distance = roadWaveDistances(road, '0,0');
    expect(distance(0, 35)).toBe(0);
    expect(distance(2, 90)).toBe(90);
    expect(distance(2, 0)).toBe(110);
    expect(distance(2, 60)).toBe(120);
  });

  it('использует все дорожные фичи региона на замыкающей клетке', () => {
    const road = [segment(0, 0, [4], 32), segment(0, 0, [7], 42), segment(1, 0, [10], 28), segment(0, 1, [1], 46)];
    const distance = roadWaveDistances(road, '0,0');
    expect(distance(0, 16)).toBe(0);
    expect(distance(1, 21)).toBe(0);
    expect(distance(2, 10)).toBe(26);
    expect(distance(3, 10)).toBe(31);
  });
});
