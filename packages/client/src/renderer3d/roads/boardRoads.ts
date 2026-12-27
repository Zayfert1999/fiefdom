/** Визуализация региона по активным миплам и истории оценки. */
/** Собирает физически замкнутые дорожные регионы для покрытия и кладки. */
import { getBundle } from '@/assets/tileGeometry';
import { tileToWorld } from '@/geometry/regions/regionStitch';
import { buildCurbMesh, type CurbBlock } from '@/geometry/tile/roads/roadCurbs';
import type { RoadRenderSegment } from './roadPlayback';
import type { RoadWaveSegment } from '@/geometry/tile/roads/roadWave';
import type { RoadBollardParams } from '@/geometry/tile/roads/curbParams';
import { tileYaw, type TileBundle } from '@/geometry/tile/tileMesh';
import type { RegionManager } from '@fiefdom/shared/game/regionManager';
import { checkRegionCompleteness, getRegionWinners } from '@fiefdom/shared/game/scoring';
import type { PlacedTile } from '@fiefdom/shared/game/types';
import { createSeededRandom } from '@fiefdom/shared/prng/seedRandom';

export interface BoardRoad {
  readonly rootKey: string;
  readonly featureKeys: readonly string[];
  readonly segments: readonly RoadRenderSegment[];
  readonly winners: readonly string[];
}

let last: { board: Map<string, PlacedTile>; manager: RegionManager; roads: readonly BoardRoad[] } | undefined;

export function clearBoardRoads(): void {
  last = undefined;
}

export function getBoardRoads(board: Map<string, PlacedTile>, manager: RegionManager): readonly BoardRoad[] {
  if (last?.board === board && last.manager === manager) return last.roads;
  const roads = collectRoadRegions(board, manager, tile => getBundle(tile.templateId, tile.geometrySeed), { previous: last });
  last = { board, manager, roads };
  return roads;
}

export function collectRoadRegions(
  board: Map<string, PlacedTile>, manager: RegionManager, bundleOf: (tile: PlacedTile) => TileBundle | null | undefined,
  { previous, preview = false }: { previous?: Pick<NonNullable<typeof last>, 'board' | 'roads'>; preview?: boolean } = {},
): BoardRoad[] {
  const cached = new Map(previous?.roads.map(road => [road.rootKey, road]));
  const roads: BoardRoad[] = [];
  const roots = new Set<string>();
  for (const tile of board.values()) for (const feature of tile.features) {
    if (feature.type !== 'road') continue;
    const rootKey = manager.find(`${tile.x},${tile.y}:${feature.id}`);
    if (!rootKey || roots.has(rootKey)) continue;
    roots.add(rootKey);
    const meta = manager.getMetadata(rootKey);
    if (!meta || (!preview && !meta.isComplete)) continue;
    const winners = getRegionWinners(manager.getMajorityWeights(meta.scoredUnitCounts));
    const old = cached.get(rootKey);
    const sameWinners = old?.winners.length === winners.length && old.winners.every((id, i) => id === winners[i]);
    // У замкнутой дороги соседние порты заняты её собственными фичами.
    // При том же составе региона и тех же тайлах следующий ход не меняет
    // замкнутость дороги и не требует повторного доступа к бандлам.
    if (previous && old && sameWinners && old.segments.length === meta.featureKeys.size &&
        old.featureKeys.every(key => meta.featureKeys.has(key)) &&
        old.segments.every(({ tileKey }) => previous.board.get(tileKey) === board.get(tileKey))) {
      roads.push(old);
      continue;
    }
    // В песочнице обходится метка подсчёта очков, но замыкание проверяется
    // по тем же портам, что и в игре, в том числе при финальном подсчёте.
    if (!checkRegionCompleteness(board, manager, rootKey, 'road')) continue;
    const featureKeys = [...meta.featureKeys].sort();
    const segments = featureKeys.flatMap(key => {
      const [tileKey, featureId] = key.split(':');
      const member = board.get(tileKey);
      if (!member) return [];
      const segment = bundleOf(member)?.roadCurbs?.get(featureId);
      const feature = member.features.find(feature => feature.id === featureId);
      return segment && feature ? [{
        tileKey, featureId, col: member.x, row: member.y, rotation: member.rotation, ports: feature.ports, segment,
      }] : [];
    });
    if (!segments.length) continue;
    // Старые регионы сохраняют идентичность, а значит и GPU-буферы, между ходами.
    roads.push(old && old.segments.length === segments.length && old.segments.every((a, i) => {
      const b = segments[i];
      return a.segment === b.segment && a.tileKey === b.tileKey && a.rotation === b.rotation &&
        a.ports.length === b.ports.length && a.ports.every((port, j) => port === b.ports[j]);
    }) && sameWinners ? old : { rootKey, featureKeys, segments, winners });
  }
  return roads;
}

interface StoneSite {
  readonly block: CurbBlock;
  readonly col: number;
  readonly row: number;
  readonly rotation: number;
  readonly segmentIndex: number;
  readonly depth: number;
}

export function buildRoadRegionVisuals(
  segments: readonly RoadWaveSegment[], colors: readonly string[], params: RoadBollardParams,
) {
  const ownersByBlock = new Map<CurbBlock, string>();
  if (params.enabled && colors.length) {
    const candidates = segments.map(({ segment: { length, width, blocks } }) => {
      const clearance = width * params.endClearanceRatio;
      const preferredSide = blocks.length && createSeededRandom(`${blocks[0].seed}:bollard`)() >= 0.5 ? 1 : 0;
      return blocks.filter(block => {
        const first = block.sections[0].point, last = block.sections[block.sections.length - 1].point;
        return block.axis > clearance && block.axis < length - clearance && block.clearance >= clearance &&
          block.length >= block.width &&
        // На сильном изгибе квадратное основание может выступить за край камня.
          Math.hypot(first[0] - last[0], first[1] - last[1]) >= block.length * 0.98;
      })
        .sort((a, b) => Number(b.side === preferredSide) - Number(a.side === preferredSide) ||
          Math.abs(a.axis - length / 2) - Math.abs(b.axis - length / 2));
    });
    const selected = candidates.flatMap(blocks => blocks.slice(0, 1));
    // При ничьей короткая дорога может показать остальных игроков на
    // противоположной стороне или в следующем подходящем свободном слоте.
    if (selected.length < colors.length) selected.push(...candidates.flatMap(blocks => blocks.slice(1))
      .slice(0, colors.length - selected.length));
    selected.forEach((block, index) => ownersByBlock.set(block, colors[index % colors.length]));
  }
  const stones: StoneSite[] = [];
  const bollards = segments.flatMap(({ col, row, rotation, segment }, segmentIndex) => segment.blocks.flatMap(block => {
    const color = ownersByBlock.get(block);
    const height = segment.width * params.heightRatio;
    const y = block.top - Math.min(block.height, height * 0.4);
    // Камень и установленный в него столбик поднимаются одним сдвигом.
    // В начале волны их общая верхняя точка скрыта под покрытием.
    const depth = (color ? y + height : block.top) - block.floor + block.height * 0.1;
    const site: StoneSite = { col, row, rotation, block, segmentIndex, depth };
    const stoneIndex = stones.push(site) - 1;
    if (!color) return [];
    const [x, z] = tileToWorld(col, row, rotation, ...block.center);
    return [{ ...site, stoneIndex, x, z, y, height, color, yaw: tileYaw(rotation) + block.yaw }];
  }));
  const { mesh, vertexEnds } = buildCurbMesh(stones, ({ col, row, rotation }, point) => tileToWorld(col, row, rotation, ...point));
  return { mesh, vertexEnds, stones, bollards };
}
