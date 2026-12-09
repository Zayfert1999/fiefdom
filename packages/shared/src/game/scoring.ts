/** Проверка завершения регионов и начисление очков по общим правилам. */
/** Проверяет замыкание регионов и формирует результат подсчёта очков для показа на клиентах. */
import { RegionManager, type FeatureKey } from './regionManager';
import type { PlacedTile, FeatureType, Port } from './types';
import {
  getPortSide,
  getStitchedPort,
  NEIGHBOR_OFFSETS,
} from './portUtils';

// ============================================
// 📌 Центральные порты для валидации завершённости
// Аналог старых направлений N, E, S, W
// ============================================
const CENTER_PORTS: Port[] = [1, 4, 7, 10];

/**
 * 🌟 Универсальная проверка замкнутости региона (12-портовая система)
 *
 * Логика:
 * - Для каждой фичи в регионе проверяем только центральные порты (1, 4, 7, 10)
 * - Угловые порты пропускаются (как в старой системе пропускались углы)
 * - Для каждого центрального порта: сосед должен существовать,
 *   и на стыкуемом порту соседа должна быть фича того же типа
 */
export function checkRegionCompleteness(
  board: Map<string, PlacedTile>,
  rm: RegionManager,
  rootKey: FeatureKey,
  featureType: FeatureType
): boolean {
  const meta = rm.getMetadata(rootKey);
  if (!meta || meta.type !== featureType) return false;

  // Монастыри проверяются отдельно через calculateMonasteryPoints
  if (featureType === 'monastery') return false;

  for (const featureKey of meta.featureKeys) {
    const [tileCoord, featureId] = featureKey.split(':');
    const [xStr, yStr] = tileCoord.split(',');
    const x = parseInt(xStr, 10);
    const y = parseInt(yStr, 10);
    const placedTile = board.get(`${x},${y}`);
    if (!placedTile) continue;

    const feature = placedTile.features.find(f => f.id === featureId);
    if (!feature || feature.type !== featureType) continue;

    // 🌟 Проверяем только центральные порты фичи
    for (const port of feature.ports) {
      // Пропускаем угловые порты (аналог старой логики)
      if (!CENTER_PORTS.includes(port)) continue;

      // Определяем сторону и смещение к соседу
      const side = getPortSide(port);
      const offset = NEIGHBOR_OFFSETS.find(o => o.dir === side);
      if (!offset) continue;

      const neighborX = x + offset.dx;
      const neighborY = y + offset.dy;
      const neighborKey = `${neighborX},${neighborY}`;
      const neighborTile = board.get(neighborKey);

      // Соседа нет — регион не замкнут
      if (!neighborTile) return false;

      // Находим стыкуемый порт на соседе
      const theirPort = getStitchedPort(port);
      const neighborFeature = neighborTile.features.find(
        f => f.ports.includes(theirPort) && f.type === featureType
      );

      // На стыкуемом порту нет фичи того же типа — регион не замкнут
      if (!neighborFeature) return false;
    }
  }

  return true;
}

/**
 * 🌟 Универсальный подсчёт очков за регион
 * 
 * @param isEndGame Если true — очки НЕ удваиваются (для конца игры)
 */
export function calculateRegionPoints(
  board: Map<string, PlacedTile>,
  rm: RegionManager,
  rootKey: FeatureKey,
  isEndGame: boolean = false
): number {
  const meta = rm.getMetadata(rootKey);
  if (!meta) return 0;

  switch (meta.type) {
    case 'road':
      return calculateRoadPoints(board, rm, rootKey, isEndGame);
    case 'city':
      return calculateCityPoints(board, rm, rootKey, isEndGame);
    case 'field':
      return calculateFieldPoints(board, rm, rootKey);
    case 'monastery':
      return calculateMonasteryPointsForRegion(board, rootKey);
    default:
      return 0;
  }
}

/**
 * 🌟 Подсчёт очков за дорогу
 */
function calculateRoadPoints(
  board: Map<string, PlacedTile>,
  rm: RegionManager,
  rootKey: FeatureKey,
  isEndGame: boolean = false
): number {
  const meta = rm.getMetadata(rootKey);
  if (!meta || meta.type !== 'road') return 0;

  const uniqueTiles = new Set<string>();
  for (const featureKey of meta.featureKeys) {
    const [tileCoord] = featureKey.split(':');
    uniqueTiles.add(tileCoord);
  }

  const basePoints = uniqueTiles.size;

  const totalPoints = uniqueTiles.size;
  const isComplete = checkRegionCompleteness(board, rm, rootKey, 'road');

  console.log(`🛣️ [Scoring] Дорога ${rootKey}: ${basePoints} тайлов, замкнута: ${isComplete}, endGame: ${isEndGame}, очки: ${totalPoints}`);
  return totalPoints;
}

/**
 * 🌟 Подсчёт очков за город
 */
function calculateCityPoints(
  board: Map<string, PlacedTile>,
  rm: RegionManager,
  rootKey: FeatureKey,
  isEndGame: boolean = false
): number {
  const meta = rm.getMetadata(rootKey);
  if (!meta || meta.type !== 'city') return 0;

  // 🌟 Каждый тайл региона даёт 1 очко (один раз, даже если на нём две городские
  // фичи региона), каждый щит региона — ещё 1. Щиты считаются по ВСЕМ фичам региона,
  // а не только по первой фиче тайла.
  const uniqueTiles = new Set<string>();
  let shields = 0;

  for (const featureKey of meta.featureKeys) {
    const [tileCoord, featureId] = featureKey.split(':');
    const placedTile = board.get(tileCoord);
    if (!placedTile) continue;

    const feature = placedTile.features.find(f => f.id === featureId);
    if (!feature || feature.type !== 'city') continue;

    uniqueTiles.add(tileCoord);
    if (feature.shieldSpot !== undefined) shields += 1;
  }

  const basePoints = uniqueTiles.size + shields;

  const isComplete = checkRegionCompleteness(board, rm, rootKey, 'city');
  // 🌟 В середине игры завершённые города удваиваются, в конце — нет
  const totalPoints = (!isEndGame && isComplete) ? basePoints * 2 : basePoints;

  console.log(`🏰 [Scoring] Город ${rootKey}: базовые очки: ${basePoints}, замкнут: ${isComplete}, endGame: ${isEndGame}, итого: ${totalPoints}`);
  return totalPoints;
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
    const [xStr, yStr] = tileCoord.split(',');
    const x = parseInt(xStr, 10);
    const y = parseInt(yStr, 10);
    const placedTile = board.get(`${x},${y}`);
    if (!placedTile) continue;

    const fieldFeature = placedTile.features.find(f => f.id === featureId);
    if (!fieldFeature || fieldFeature.type !== 'field') continue;

    // 🌟 Проверяем adjacentCities на этом поле
    // Это единственный способ, которым поле может граничить с городом
    if (fieldFeature.adjacentCities) {
      for (const cityId of fieldFeature.adjacentCities) {
        const cityFeatureKey = `${x},${y}:${cityId}`;
        const cityRoot = rm.find(cityFeatureKey);
        if (cityRoot) {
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
  console.log(`🌾 [Scoring] Поле ${rootKey}: граничит с ${adjacentCities.size} городами, замкнуто: ${completedCities}, очки: ${points}`);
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
  allMeepleOwners: string[]; // ID всех игроков с миплами в регионе
  featureKeys: string[]; // Все featureKey в регионе
  meeples: RegionMeeple[]; // Миплы региона на момент завершения (для анимации)
  /** Клетка, на которой замкнулась дорога. У старых событий и финального подсчёта поля нет. */
  closingTileKey?: string;
}

/** После возврата миплов регион сохраняет их численность для восстановления результата. */
export function getRegionWinners(counts: ReadonlyMap<string, number>): string[] {
  const maximum = Math.max(0, ...counts.values());
  return maximum > 0
    ? [...counts].filter(([, count]) => count === maximum).map(([id]) => id)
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
  isEndGame: boolean = false
): CompletedRegion | null {
  const meta = rm.getMetadata(rootKey);
  if (!meta) return null;

  // Очки считаются универсальной функцией
  const points = calculateRegionPoints(board, rm, rootKey, isEndGame);

  const winners = getRegionWinners(meta.meepleCounts);
  const allMeepleOwners = Array.from(meta.meepleCounts.keys());

  // Миплы региона — собираем ДО того, как они будут сняты с доски
  const meeples: RegionMeeple[] = [];
  for (const featureKey of meta.featureKeys) {
    const [tileKey, featureId] = featureKey.split(':');
    const tile = board.get(tileKey);
    const meeple = tile?.meeple;
    if (!tile || !meeple || meeple.isTemporary || meeple.featureId !== featureId) continue;

    const feature = tile.features.find(f => f.id === featureId);
    meeples.push({
      tileKey,
      featureId,
      playerId: meeple.playerId,
      color: meeple.color,
      x: meeple.x,
      y: meeple.y,
      rotation: tile.rotation,
      featureType: feature?.type ?? meta.type,
    });
  }

  return {
    rootKey,
    type: meta.type,
    points,
    winners,
    allMeepleOwners,
    featureKeys: [...meta.featureKeys],
    meeples,
  };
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
    // 🌟 В середине игры обрабатываем только дороги, города и монастыри
    if (feature.type !== 'road' && feature.type !== 'city' && feature.type !== 'monastery') continue;

    const featureKey: FeatureKey = `${tile.x},${tile.y}:${feature.id}`;
    const rootKey = rm.find(featureKey);

    if (!rootKey || processedRoots.has(rootKey)) continue;
    processedRoots.add(rootKey);

    const meta = rm.getMetadata(rootKey);
    if (!meta || meta.isComplete) continue;

    const isComplete = feature.type === 'monastery'
      ? calculateMonasteryPoints(board, tile.x, tile.y).isComplete
      : checkRegionCompleteness(board, rm, rootKey, feature.type);
    if (!isComplete) continue;

    // 🌟 Используем общую функцию
    const region = buildCompletedRegion(board, rm, rootKey, false);
    if (region) completed.push(feature.type === 'road' ? { ...region, closingTileKey: `${tile.x},${tile.y}` } : region);

    console.log(`✅ [Scoring] Регион ${feature.type} с корнем ${rootKey} завершён`);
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
      if (!meta || meta.isComplete) continue;

      // Монастырь завершён, если все 8 соседей на месте
      const { isComplete } = calculateMonasteryPoints(board, x, y);
      if (!isComplete) continue;

      // 🌟 Используем общую функцию
      const region = buildCompletedRegion(board, rm, rootKey, false);
      if (region) completed.push(region);


      console.log(`✅ [Scoring] Монастырь на (${x},${y}) завершён (+${region?.points} очков)`);

    }
  }

  return completed;
}

/**
 * 🌟 Находит все незавершённые регионы с миплами (для конца игры).
 * 
 * В отличие от findCompletedRegionsOnTile:
 * - Итерирует ВСЕ тайлы, а не только последний
 * - Включает поля (которые не обрабатываются в середине игры)
 * - Использует isEndGame=true для подсчёта очков
 */
export function findAllIncompleteRegionsWithMeeples(
    board: Map<string, PlacedTile>,
    rm: RegionManager,
): CompletedRegion[] {
    const regions: CompletedRegion[] = [];
    const processedRoots = new Set<string>();

    for (const tile of board.values()) {
        for (const feature of tile.features) {
            const featureKey: FeatureKey = `${tile.x},${tile.y}:${feature.id}`;
            const rootKey = rm.find(featureKey);

            if (!rootKey || processedRoots.has(rootKey)) continue;
            processedRoots.add(rootKey);

            const meta = rm.getMetadata(rootKey);
            if (!meta) continue;
            if (meta.isComplete) continue;
            if (meta.meepleCounts.size === 0) continue;

            // 🌟 Используем общую функцию с isEndGame=true
            const region = buildCompletedRegion(board, rm, rootKey, true);
            if (region) {
                regions.push(region);
                console.log(`🏆 [Scoring] EndGame: ${meta.type} ${rootKey} → ${region.points} очков`);
            }
        }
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
  console.log(`⛪ [Scoring] Монастырь на (${x},${y}): ${points - 1} соседей, очки: ${points}, завершён: ${isComplete}`);

  return { points, isComplete };
}

function calculateMonasteryPointsForRegion(
  board: Map<string, PlacedTile>,
  rootKey: FeatureKey
): number {
  const [tileCoord] = rootKey.split(':');
  const [xStr, yStr] = tileCoord.split(',');
  const x = parseInt(xStr, 10);
  const y = parseInt(yStr, 10);

  return calculateMonasteryPoints(board, x, y).points;
}
