/** Выбирает источники дорожных волн по доступным тайлам завершённых регионов песочницы. */
import type { BoardRoad } from '@/renderer3d/roads/boardRoads';

export function pickRoadWaveSources(roads: readonly BoardRoad[], random: () => number): ReadonlyMap<string, string> {
  const sources = new Map<string, string>();
  for (const { rootKey, segments } of roads) {
    // У тайла может быть несколько концов одного региона. Он участвует
    // в выборе один раз, даже если на нём несколько подходящих сегментов.
    const tiles = [...new Set(segments.filter(({ segment }) => segment.blocks.length).map(({ tileKey }) => tileKey))];
    if (tiles.length) sources.set(rootKey, tiles[Math.floor(random() * tiles.length)]);
  }
  return sources;
}
