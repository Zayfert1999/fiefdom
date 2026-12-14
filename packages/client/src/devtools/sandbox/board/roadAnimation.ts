/** Выбирает источники волны покрытия и кладки на завершённых дорогах песочницы. */
import type { BoardRoad } from '@/renderer3d/roads/boardRoads';

export function pickRoadWaveSources(roads: readonly BoardRoad[], random: () => number): ReadonlyMap<string, string> {
  const sources = new Map<string, string>();
  for (const { rootKey, segments } of roads) {
    // У тайла может быть несколько концов одного региона. Он участвует
    // в выборе один раз, даже если на нём несколько подходящих сегментов.
    const withCurbs = segments.filter(({ segment }) => segment.blocks.length);
    // У дороги без камней по-прежнему анимируется покрытие.
    const tiles = [...new Set((withCurbs.length ? withCurbs : segments).map(({ tileKey }) => tileKey))];
    if (tiles.length) sources.set(rootKey, tiles[Math.floor(random() * tiles.length)]);
  }
  return sources;
}
