/** Детерминированные доски для проверки игровых поверхностей, волн и ресурсов рендера. */
import { createPlacedUnit, withPlacedUnits } from '@fiefdom/shared/game/placedUnits';
import { createUnitInventory } from '@fiefdom/shared/game/unitInventory';
import { createDeck, drawPlayableTile, takeStartTile } from '@fiefdom/shared/game/deck';
import { getTileDefinition } from '@fiefdom/shared/content/tileData';
import { resolveGameContent } from '@fiefdom/shared/content/resolveGameContent';
import { RegionManager } from '@fiefdom/shared/game/regionManager';
import { createUnitRegistry } from '@fiefdom/shared/game/unitRegistry';
import { buildCompletedRegion, checkRegionCompleteness } from '@fiefdom/shared/game/scoring';
import { applyTileToBoardAndRM, getValidPlacementCells, getValidRotations } from '@fiefdom/shared/game/tileUtils';
import type { PlacedTile, Player, TileDefinition, TileInstance } from '@fiefdom/shared/game/types';
import type { GameStore } from '@/state/useGameStore';

export const SEED = 72183;

/** Последовательные снимки одной партии на полной базовой колоде. */
export function makeDeckBenchmark() {
  const content = resolveGameContent({ expansions: ['farmers'] });
  const fullDeck = createDeck(content.tiles, String(SEED), seed => seed);
  const { startTile, deck } = takeStartTile(fullDeck, content.startTileId);
  const snapshots = new Map<number, ReturnType<typeof applyTileToBoardAndRM>>();
  let state = applyTileToBoardAndRM(new Map(), new RegionManager(createUnitRegistry(content.units)), startTile, 0, 0, 0);
  snapshots.set(1, state);
  let remaining = deck;
  while (remaining.length) {
    const { drawnTile, newDeck } = drawPlayableTile(remaining, state.newBoard);
    if (!drawnTile) throw new Error('В визуальном стенде остались тайлы без допустимых ходов');
    const cells = [...getValidPlacementCells(drawnTile, state.newBoard)];
    const distance = (key: string) => key.split(',').reduce((sum, axis) => sum + Number(axis) ** 2, 0);
    cells.sort((a, b) => distance(a) - distance(b) || a.localeCompare(b));
    const [x, y] = cells[0].split(',').map(Number);
    state = applyTileToBoardAndRM(state.newBoard, state.newRM, drawnTile, x, y,
      getValidRotations(drawnTile, state.newBoard, x, y)[0]);
    if (state.newBoard.size === 8 || state.newBoard.size === 36) snapshots.set(state.newBoard.size, state);
    remaining = newDeck;
  }
  snapshots.set(fullDeck.length, state);
  return snapshots;
}

export function makeFixture(now: number) {
  const content = resolveGameContent({ expansions: ['farmers'] });
  const definitions = content.tiles;
  let board = new Map<string, PlacedTile>();
  let regions = new RegionManager(createUnitRegistry(content.units));
  let seed = SEED;
  const random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  const instance = (tile: TileDefinition, index: number): TileInstance => ({ id: tile.id, features: tile.features, geometrySeed: `${SEED}:${tile.id}:${index}` });
  const put = (tile: TileDefinition, x: number, y: number, rotation: PlacedTile['rotation']) => {
    const result = applyTileToBoardAndRM(board, regions, instance(tile, board.size), x, y, rotation);
    board = result.newBoard;
    regions = result.newRM;
  };

  const cross = definitions.find((tile) => tile.id === 'tile_CCRC');
  const cap = definitions.find((tile) => {
    const cities = tile.features.filter((feature) => feature.type === 'city');
    return cities.length === 1 && cities[0].ports.length === 1 && cities[0].ports.includes(1)
      && tile.features.every((feature) => feature.type === 'city' || feature.type === 'field');
  });
  if (!cross || !cap) throw new Error('Missing visual fixture city tiles');
  put(cross, 0, 0, 0);
  put(cap, 0, -1, 180);
  put(cap, -1, 0, 90);
  put(cap, 1, 0, 270);

  const distance = (key: string) => key.split(',').reduce((sum, coord) => sum + Number(coord) ** 2, 0);
  for (let i = 0; i < 54; i++) {
    for (let retry = 0; retry < 30; retry++) {
      const tile = definitions[Math.floor(random() * definitions.length)];
      const cells = [...getValidPlacementCells(tile, board)].sort((a, b) => distance(a) - distance(b));
      if (cells.length === 0) continue;
      const [x, y] = cells[Math.floor(random() * Math.min(cells.length, 10))].split(',').map(Number);
      put(tile, x, y, getValidRotations(tile, board, x, y)[0]);
      break;
    }
  }
  if (board.size !== 58) throw new Error(`Expected 58 tiles, got ${board.size}`);

  const centerKey = `0,0:${cross.features.find(feature => feature.type === 'city')!.id}`;
  for (const [cell, tile] of board) {
    for (const feature of tile.features) {
      const key = `${cell}:${feature.id}`;
      if (feature.type === 'city' && regions.find(key) !== regions.find(centerKey) &&
          checkRegionCompleteness(board, regions, key, 'city')) {
        regions.markScored(key, 0, true);
      }
    }
  }

  const players: Player[] = [
    { id: 'p1', name: 'Красные', color: '#ec3131' },
    { id: 'p2', name: 'Синие', color: '#376dfa' },
  ].map((player) => ({
    ...player, score: 0, inventory: createUnitInventory(content.units, { meeple: 6 }), pointsByCategory: { field: 0, road: 0, city: 0, monastery: 0 },
  }));
  const roadCell = [...board.keys()].sort((a, b) => distance(a) - distance(b))
    .find((key) => key !== '0,0' && key !== '1,0' && board.get(key)?.features.some((feature) => feature.type === 'road'));
  if (!roadCell) throw new Error('Missing visual fixture road for the red meeple');
  for (const [i, cell] of [roadCell, '1,0'].entries()) {
    const tile = board.get(cell)!;
    const feature = tile.features.find((candidate) => candidate.type === (i === 0 ? 'road' : 'field'))!;
    const player = players[i];
    regions.addOwner(`${cell}:${feature.id}`, player.id);
    regions.addUnit(`${cell}:${feature.id}`, player.id, 'meeple');
    board.set(cell, withPlacedUnits(tile, [createPlacedUnit({ playerId: player.id, featureId: feature.id, color: player.color, x: 50, y: 50 }, 'meeple')]));
  }

  const center = board.get('0,0')!;
  const city = center.features.find((feature) => feature.type === 'city')!;
  const cityKey = `0,0:${city.id}`;
  const scoringBoard = new Map(board);
  scoringBoard.set('0,0', withPlacedUnits(center, [
    createPlacedUnit({ playerId: players[0].id, featureId: city.id, color: players[0].color, x: 50, y: 50 }, 'meeple'),
  ]));
  // После возврата мипла эти данные остаются у завершённого города.
  regions.addOwner(cityKey, players[0].id);
  regions.addUnit(cityKey, players[0].id, 'meeple');
  const completedRegion = buildCompletedRegion(scoringBoard, regions, regions.find(cityKey) ?? cityKey);
  if (!completedRegion?.points || !completedRegion.meeples.length) throw new Error('Missing scoring fixture winner');
  regions.markScored(completedRegion.rootKey, completedRegion.points, true);

  const drawnTile = definitions.find((tile) => getValidPlacementCells(tile, board).size > 0);
  if (!drawnTile) throw new Error('Missing legal tile in hand');
  // Назначаем владельца региону на краю доски для сценария предпросмотра.
  function findPreview() {
    for (const tile of definitions) {
      const cells = [...getValidPlacementCells(tile, board)].sort((a, b) => distance(a) - distance(b));
      for (const cell of cells) {
        const [x, y] = cell.split(',').map(Number);
        const rotations = getValidRotations(tile, board, x, y);
        if (rotations.length < 2 || tile.features.length < 2) continue;
        const { newRM } = applyTileToBoardAndRM(board, regions, tile, x, y, rotations[0]);
        for (const feature of tile.features) {
          const key = `${cell}:${feature.id}`;
          const connected = [...(newRM.getMetadata(key)?.featureKeys ?? [])].find((neighbor) => !neighbor.startsWith(`${cell}:`));
          if (!connected) continue;
          const regionManager = regions.clone();
          regionManager.addOwner(connected, players[0].id);
          regionManager.addUnit(connected, players[0].id, 'meeple');
          return { tile: instance(tile, board.size + 1), x, y, regionManager };
        }
      }
    }
    throw new Error('Missing rotatable preview with ownership in the visual fixture');
  }
  const state: Partial<GameStore> = {
    content, board, drawnTile: instance(drawnTile, board.size), players,
    regionManager: regions,
    phase: 'placeTile',
    totalTiles: definitions.reduce((count, tile) => count + tile.quantity, 0),
    deckCount: 13,
    gameStartTime: now,
    enabledDeckView: true,
    showRegions: true,
    visibleFeatureTypes: ['field', 'road', 'city'],
    lastPlacedTiles: new Map([
      ['p1', { x: 0, y: 0, color: players[0].color }],
      ['p2', { x: 1, y: 0, color: players[1].color }],
    ]),
  };
  const scoredPlayers = players.map((player) => completedRegion.winners.includes(player.id) ? {
    ...player,
    score: completedRegion.points,
    pointsByCategory: { ...player.pointsByCategory, [completedRegion.type]: completedRegion.points },
  } : player);
  const completedRoads = new Set<string>();
  for (const [cell, tile] of board) for (const feature of tile.features) {
    if (feature.type !== 'road') continue;
    const root = regions.find(`${cell}:${feature.id}`);
    if (root && !completedRoads.has(root) && checkRegionCompleteness(board, regions, root, 'road')) completedRoads.add(root);
  }
  const roadRoot = [...completedRoads].filter(root => !regions.getMetadata(root)?.unitCounts.size).sort((a, b) =>
    (regions.getMetadata(b)?.featureKeys.size ?? 0) - (regions.getMetadata(a)?.featureKeys.size ?? 0))[0];
  if (!roadRoot) throw new Error('В визуальной доске ожидалась замкнутая дорога');
  const roadManager = regions.clone();
  for (const root of completedRoads) {
    if (root !== roadRoot && !regions.getMetadata(root)?.unitCounts.size) roadManager.markScored(root, 0, true);
  }
  for (const player of players) {
    roadManager.addOwner(roadRoot, player.id);
    roadManager.addUnit(roadRoot, player.id, 'meeple');
  }
  const road = buildCompletedRegion(board, roadManager, roadRoot);
  if (!road) throw new Error('В визуальной доске отсутствует событие завершения дороги');
  roadManager.markScored(roadRoot, road.points, true);
  road.closingTileKey = road.featureKeys.map(key => key.split(':')[0]).sort((a, b) => distance(a) - distance(b))[0];

  function monasteryCompletion(withRoad: boolean) {
    const tile = [...board.values()].find(member => member.features.some(feature => feature.type === 'monastery')
      && member.features.some(feature => feature.type === 'road') === withRoad);
    if (!tile) throw new Error('В визуальной доске отсутствует нужный тип монастыря');
    let completedBoard = board;
    let manager = roadManager;
    // Используем существующую доску, дополняя только два–три нужных тайла.
    // Поля по краю квадрата по-прежнему продолжаются на соседние клетки.
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const x = tile.x + dx, y = tile.y + dy;
      if (completedBoard.has(`${x},${y}`)) continue;
      const candidate = definitions.find(next => !next.features.some(feature => feature.type === 'monastery')
        && getValidRotations(next, completedBoard, x, y).length > 0);
      if (!candidate) throw new Error('Не удалось замкнуть область монастыря в тестовой доске');
      const rotation = getValidRotations(candidate, completedBoard, x, y)[0];
      const next = applyTileToBoardAndRM(completedBoard, manager, instance(candidate, completedBoard.size), x, y, rotation);
      completedBoard = next.newBoard;
      manager = next.newRM;
    }
    const feature = tile.features.find(feature => feature.type === 'monastery')!;
    const adjacentRoad = tile.features.find(feature => feature.type === 'road');
    if (adjacentRoad && !manager.getMetadata(`${tile.x},${tile.y}:${adjacentRoad.id}`)?.isComplete) {
      throw new Error('Волна монастыря должна проходить по ранее замощённой дороге');
    }
    const region = buildCompletedRegion(completedBoard, manager, `${tile.x},${tile.y}:${feature.id}`);
    if (region?.points !== 9) throw new Error('Ожидался завершённый монастырь');
    return { board: completedBoard, manager, region, tile };
  }

  return {
    state, players, scoredPlayers, completedRegion, preview: findPreview(), validCells: getValidPlacementCells(drawnTile, board),
    road, roadManager, monasteryCompletion,
  };
}

export function makeCompletionBenchmark() {
  const template = (id: string) => {
    const tile = getTileDefinition(id);
    if (!tile) throw new Error(`Отсутствует тайл ${id}`);
    return tile;
  };
  const wholeCity = template('tile_CCCC-S'), cityCap = template('tile_CFFF');
  const straight = template('tile_RFRF'), roadCap = template('tile_FFRF-M');
  let board = new Map<string, PlacedTile>();
  let manager = new RegionManager();
  const put = (tile: TileDefinition, x: number, y: number, rotation: PlacedTile['rotation']) => {
    const result = applyTileToBoardAndRM(board, manager, { ...tile, geometrySeed: `completion-benchmark:${tile.id}` }, x, y, rotation);
    board = result.newBoard;
    manager = result.newRM;
  };
  const closedRoot = (x: number, y: number, type: 'road' | 'city') => {
    const tile = board.get(`${x},${y}`)!;
    const feature = tile.features.find(entry => entry.type === type)!;
    const root = manager.find(`${x},${y}:${feature.id}`)!;
    if (!checkRegionCompleteness(board, manager, root, type)) throw new Error(`Стенд не замкнул ${type} ${root}`);
    return root;
  };

  // Город из 21 тайла и длинная дорога с двумя колпаками. Остальные
  // дороги уже завершены и дают фон для оценки лишних проходов рендера.
  for (let x = 0; x < 3; x++) for (let y = 0; y < 3; y++) put(wholeCity, x, y, 0);
  for (let i = 0; i < 3; i++) {
    put(cityCap, i, -1, 180);
    put(cityCap, i, 3, 0);
    put(cityCap, -1, i, 90);
    put(cityCap, 3, i, 270);
  }
  put(roadCap, 5, 0, 0);
  for (let y = 1; y <= 10; y++) put(straight, 5, y, 0);
  put(roadCap, 5, 11, 180);
  const settledRoads = 20;
  for (let i = 0; i < settledRoads; i++) {
    const x = 7 + (i % 5) * 2;
    const y = Math.floor(i / 5) * 3;
    put(roadCap, x, y, 0);
    put(roadCap, x, y + 1, 180);
    manager.markScored(closedRoot(x, y, 'road'), 0, true);
  }
  const cityRoot = closedRoot(0, 0, 'city'), roadRoot = closedRoot(5, 6, 'road');
  for (const root of [cityRoot, roadRoot]) {
    manager.addOwner(root, 'p1');
    manager.addUnit(root, 'p1', 'meeple');
  }
  const city = buildCompletedRegion(board, manager, cityRoot)!;
  const road = { ...buildCompletedRegion(board, manager, roadRoot)!, closingTileKey: '5,6' };
  manager.markScored(cityRoot, city.points, true);
  manager.markScored(roadRoot, road.points, true);
  return { board, manager, city, road, settledRoads };
}
