/** Замыкание связных регионов и расчёт очков без применения результата. */
import type { RegionManager, RegionMetadata, FeatureKey } from './regionManager';
import type { PlacedTile, FeatureType } from './types';
import {
  getPortSide,
  getStitchedPort,
  NEIGHBOR_OFFSETS,
} from './portUtils';

/**
 * Проверяет все фактические выходы дороги или города. Совпадения типа порта
 * недостаточно: обе фичи должны входить в один регион DSU.
 */
export function checkRegionCompleteness(
  board: Map<string, PlacedTile>,
  rm: RegionManager,
  rootKey: FeatureKey,
  featureType: FeatureType
): boolean {
  const root = rm.find(rootKey);
  const meta = rm.getMetadata(rootKey);
  if (!root || !meta?.featureKeys.size || meta.type !== featureType ||
      (featureType !== 'city' && featureType !== 'road')) return false;

  for (const featureKey of meta.featureKeys) {
    const [tileKey, featureId] = featureKey.split(':');
    const tile = board.get(tileKey);
    const feature = tile?.features.find(f => f.id === featureId && f.type === featureType);
    if (!tile || !feature || rm.find(featureKey) !== root) return false;

    for (const port of feature.ports) {
      const offset = NEIGHBOR_OFFSETS[getPortSide(port)];
      if (!offset) return false;
      const neighborKey = `${tile.x + offset.dx},${tile.y + offset.dy}`;
      const neighbor = board.get(neighborKey)?.features.find(
        f => f.type === featureType && f.ports.includes(getStitchedPort(port))
      );
      if (!neighbor || rm.find(`${neighborKey}:${neighbor.id}`) !== root) return false;
    }
  }
  return true;
}

/** Стоимость города зависит от его геометрической завершённости. */
function calculateCityPoints(board: Map<string, PlacedTile>, meta: RegionMetadata, isComplete: boolean): number {
  const uniqueTiles = new Set<string>();
  let shields = 0;
  // Один тайл может содержать несколько фич этого города. Тайл даёт очки
  // один раз, а щиты учитываются по всем фичам, входящим в регион.
  for (const featureKey of meta.featureKeys) {
    const [tileKey, featureId] = featureKey.split(':');
    const feature = board.get(tileKey)?.features.find(f => f.id === featureId && f.type === 'city');
    if (!feature) continue;
    uniqueTiles.add(tileKey);
    if (feature.hasShield) shields++;
  }
  return (uniqueTiles.size + shields) * (isComplete ? 2 : 1);
}

/**
 * 🌟 Поиск всех городов, граничащих с полем
 * Экспортируется для использования в DebugPanel
 * 
 * Поле граничит с городом ТОЛЬКО через adjacentCities на том же тайле.
 * Если поле в тайле A соединено через DSU с полем в тайле B,
 * и поле B граничит с городом — то весь регион поля получает очки за этот город.
 * 
 * @returns Map<cityRootKey, isComplete> — ключ города и флаг его завершённости
 */
export function getAdjacentCitiesForField(
  board: Map<string, PlacedTile>,
  rm: RegionManager,
  rootKey: FeatureKey
): Map<string, boolean> {
  const meta = rm.getMetadata(rootKey);
  if (!meta || meta.type !== 'field') return new Map();

  const adjacentCities = new Map<string, boolean>();

  // 🌟 Проходим по всем фичам поля в регионе (уже объединены через DSU)
  for (const featureKey of meta.featureKeys) {
    const [tileCoord, featureId] = featureKey.split(':');
    const placedTile = board.get(tileCoord);
    if (!placedTile) continue;

    const fieldFeature = placedTile.features.find(f => f.id === featureId);
    if (!fieldFeature || fieldFeature.type !== 'field') continue;

    // 🌟 Проверяем adjacentCities на этом поле
    // Это единственный способ, которым поле может граничить с городом
    if (fieldFeature.adjacentCities) {
      for (const cityId of fieldFeature.adjacentCities) {
        const cityFeatureKey = `${tileCoord}:${cityId}`;
        const cityRoot = rm.find(cityFeatureKey);
        if (cityRoot && !adjacentCities.has(cityRoot)) {
          // Проверяем завершённость города и сохраняем результат
          const isComplete = checkRegionCompleteness(board, rm, cityRoot, 'city');
          adjacentCities.set(cityRoot, isComplete);
        }
      }
    }
  }

  return adjacentCities;
}

/**
 * 🌟 Подсчёт очков за поле
 * 3 очка за каждый замкнутый город, граничащий с полем
 * 
 * Поле граничит с городом ТОЛЬКО через adjacentCities на том же тайле.
 * Если поле в тайле A соединено через DSU с полем в тайле B,
 * и поле B граничит с городом — то весь регион поля получает очки за этот город.
 */
function calculateFieldPoints(
  board: Map<string, PlacedTile>,
  rm: RegionManager,
  rootKey: FeatureKey
): number {
  const meta = rm.getMetadata(rootKey);
  if (!meta || meta.type !== 'field') return 0;

  // 🌟 Используем вынесенную функцию
  const adjacentCities = getAdjacentCitiesForField(board, rm, rootKey);

  let completedCities = 0;
  for (const isComplete of adjacentCities.values()) {
    if (isComplete) completedCities++;
  }

  const points = completedCities * 3;

  return points;
}

/**
 * Проверка завершённых регионов на конкретном тайле
 * Возвращает список завершённых регионов с их данными
 */
/**
 * Мипл, который участвует в завершённом регионе. Содержит всё, что нужно для
 * анимации, — клиенту не нужно искать мипла на своей доске (она к моменту
 * анимации уже может быть обновлена сервером).
 */
export interface RegionMeeple {
  tileKey: string;       // "x,y" тайла
  featureId: string;
  playerId: string;
  color: string;
  x: number;             // SVG-координаты мипла внутри тайла
  y: number;
  rotation: number;      // поворот тайла
  featureType: FeatureType;
}

export interface CompletedRegion {
  rootKey: FeatureKey;
  type: FeatureType;
  points: number;
  winners: string[]; // ID игроков-победителей
  isComplete: boolean; // Геометрическая завершённость в момент оценки
  featureKeys: string[]; // Все featureKey в регионе
  meeples: RegionMeeple[]; // Миплы региона на момент завершения (для анимации)
  /** Клетка, на которой замкнулась дорога. У старых событий и финального подсчёта поля нет. */
  closingTileKey?: string;
}

/** После возврата миплов регион сохраняет их численность для восстановления результата. */
export function getRegionWinners(counts: ReadonlyMap<string, number>): string[] {
  const maximum = Math.max(0, ...counts.values());
  return maximum > 0
    ? [...counts].filter(([, count]) => count === maximum).map(([id]) => id).sort()
    : [];
}

/**
 * 🌟 Формирует CompletedRegion из rootKey.
 * Единый источник истины для формирования данных региона.
 * 
 * Используется и в середине игры (findCompletedRegionsOnTile),
 * и в конце игры (findAllIncompleteRegionsWithMeeples).
 */
export function buildCompletedRegion(
  board: Map<string, PlacedTile>,
  rm: RegionManager,
  rootKey: FeatureKey,
  knownComplete?: true
): CompletedRegion | null {
  const meta = rm.getMetadata(rootKey);
  if (!meta || meta.isScored) return null;

  const monastery = meta.type === 'monastery'
    ? knownComplete ? { points: 9, isComplete: true } : monasteryPointsForRegion(board, rootKey)
    : null;
  const isComplete = knownComplete ?? (monastery?.isComplete ?? checkRegionCompleteness(board, rm, rootKey, meta.type));
  let points: number;
  switch (meta.type) {
    case 'road':
      points = new Set([...meta.featureKeys].map(key => key.split(':')[0])).size;
      break;
    case 'city':
      points = calculateCityPoints(board, meta, isComplete);
      break;
    case 'field':
      points = calculateFieldPoints(board, rm, rootKey);
      break;
    case 'monastery':
      points = monastery?.points ?? 0;
      break;
  }

  const winners = getRegionWinners(meta.meepleCounts);


  return {
    rootKey,
    type: meta.type,
    points,
    winners,
    isComplete,
    featureKeys: [...meta.featureKeys],
    meeples: getRegionMeeples(board, meta),
  };
}

/** Проецирует активных миплов региона с доски до их снятия и показа возврата. */
export function getRegionMeeples(board: ReadonlyMap<string, PlacedTile>, meta: RegionMetadata): RegionMeeple[] {
  const meeples: RegionMeeple[] = [];
  for (const featureKey of meta.featureKeys) {
    const [tileKey, featureId] = featureKey.split(':');
    const tile = board.get(tileKey);
    const meeple = tile?.meeple;
    if (!tile || !meeple || meeple.isTemporary || meeple.featureId !== featureId) continue;

    meeples.push({
      tileKey,
      featureId,
      playerId: meeple.playerId,
      color: meeple.color,
      x: meeple.x,
      y: meeple.y,
      rotation: tile.rotation,
      featureType: meta.type,
    });
  }

  return meeples;
}

export function findCompletedRegionsOnTile(
  board: Map<string, PlacedTile>,
  rm: RegionManager,
  tile: PlacedTile
): CompletedRegion[] {
  const completed: CompletedRegion[] = [];
  const processedRoots = new Set<string>();

  // ============================================
  // 🛣️ ШАГ 1: Дороги и города
  // Проверяем только фичи последнего тайла
  // ============================================
  for (const feature of tile.features) {
    if (feature.type !== 'road' && feature.type !== 'city') continue;

    const featureKey: FeatureKey = `${tile.x},${tile.y}:${feature.id}`;
    const rootKey = rm.find(featureKey);

    if (!rootKey || processedRoots.has(rootKey)) continue;
    processedRoots.add(rootKey);

    const meta = rm.getMetadata(rootKey);
    if (!meta || meta.isScored) continue;

    const isComplete = checkRegionCompleteness(board, rm, rootKey, feature.type);
    if (!isComplete) continue;

    // 🌟 Используем общую функцию
    const region = buildCompletedRegion(board, rm, rootKey, true);
    if (region) completed.push(feature.type === 'road' ? { ...region, closingTileKey: `${tile.x},${tile.y}` } : region);

  }

  // ============================================
  // ⛪ ШАГ 2: Монастыри
  // Проверяем сам тайл + все 8 соседей
  // Монастырь может завершиться от установки ЛЮБОГО соседнего тайла
  // ============================================
  const positionsToCheck: Array<[number, number]> = [
    [tile.x, tile.y],           // сам тайл (если там монастырь)
    [tile.x - 1, tile.y - 1],   // NW
    [tile.x, tile.y - 1],       // N
    [tile.x + 1, tile.y - 1],   // NE
    [tile.x - 1, tile.y],       // W
    [tile.x + 1, tile.y],       // E
    [tile.x - 1, tile.y + 1],   // SW
    [tile.x, tile.y + 1],       // S
    [tile.x + 1, tile.y + 1],   // SE
  ];

  for (const [x, y] of positionsToCheck) {
    const neighborTile = board.get(`${x},${y}`);
    if (!neighborTile) continue;

    // Ищем фичи типа 'monastery' в этом тайле
    for (const feature of neighborTile.features) {
      if (feature.type !== 'monastery') continue;

      const featureKey: FeatureKey = `${x},${y}:${feature.id}`;
      const rootKey = rm.find(featureKey);

      if (!rootKey || processedRoots.has(rootKey)) continue;
      processedRoots.add(rootKey);

      const meta = rm.getMetadata(rootKey);
      if (!meta || meta.isScored) continue;

      // Монастырь завершён, если все 8 соседей на месте
      const { isComplete } = calculateMonasteryPoints(board, x, y);
      if (!isComplete) continue;

      // 🌟 Используем общую функцию
      const region = buildCompletedRegion(board, rm, rootKey, true);
      if (region) completed.push(region);

    }
  }

  return completed;
}

/** Финальная оценка посещает только занятые регионы без ранее начисленных очков. */
export function findUnscoredRegionsWithMeeples(
  board: Map<string, PlacedTile>,
  rm: RegionManager,
): CompletedRegion[] {
  const regions: CompletedRegion[] = [];
  const processedRoots = new Set<string>();

  for (const [tileKey, tile] of board) {
    if (!tile.meeple || tile.meeple.isTemporary) continue;
    const root = rm.find(`${tileKey}:${tile.meeple.featureId}`);
    if (!root || processedRoots.has(root)) continue;
    processedRoots.add(root);

    const region = buildCompletedRegion(board, rm, root);
    if (region) regions.push(region);
  }
  return regions;
}

/**
 * 🌟 Подсчёт очков за монастырь
 * 1 очко за сам монастырь + 1 очко за каждый окружающий тайл (максимум 9)
 * 
 * Завершённость определяется как points === 9 (все 8 соседей на месте)
 */
export function calculateMonasteryPoints(
  board: Map<string, PlacedTile>,
  x: number,
  y: number
): { points: number; isComplete: boolean } {
  // 🌟 8 направлений: N, NE, E, SE, S, SW, W, NW
  const neighbors = [
    [0, -1], [1, -1], [1, 0], [1, 1],
    [0, 1], [-1, 1], [-1, 0], [-1, -1]
  ];

  let points = 1; // сам монастырь

  for (const [dx, dy] of neighbors) {
    if (board.has(`${x + dx},${y + dy}`)) {
      points++;
    }
  }

  const isComplete = points === 9;

  return { points, isComplete };
}

function monasteryPointsForRegion(
  board: Map<string, PlacedTile>,
  rootKey: FeatureKey
) {
  const [tileCoord] = rootKey.split(':');
  const [xStr, yStr] = tileCoord.split(',');
  const x = parseInt(xStr, 10);
  const y = parseInt(yStr, 10);

  return calculateMonasteryPoints(board, x, y);
}
