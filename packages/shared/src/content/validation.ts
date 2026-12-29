/** Проверка JSON до его использования игровым каталогом и песочницей. */
import { cityDepthRange } from './cityDepth';
import { z } from 'zod';
import { PORTS_COUNT } from '../game/portUtils';
import type { ExpansionDefinition } from './types';
import { GARDEN_REGION_ID } from '../game/types';

const id = z.string().min(1);
const spotCoordinate = z.number().min(-50).max(50);
const spot = z.strictObject({ x: spotCoordinate, y: spotCoordinate });
const positiveCount = z.number().int().positive();

export const expansionRefSchema = z.strictObject({ id, version: z.string().min(1) });
const cityDepthEditSchema = z.strictObject({ tileId: id, featureId: id, depth: z.number(), previousDepth: z.number() });
const featureSchema = z.strictObject({
  id,
  type: z.enum(['road', 'city', 'monastery', 'field']),
  ports: z.array(z.number().int().min(0).max(PORTS_COUNT - 1)),
  meepleSpot: spot,
  depth: z.number().optional(),
  hasShield: z.boolean().optional(),
  shieldSpot: spot.optional(),
  adjacentCities: z.array(id).optional(),
});

const expansionSchema = expansionRefSchema.extend({
  $schema: z.string().optional(),
  name: z.string().min(1),
  description: z.string(),
  setup: z.strictObject({ startTileId: id }).optional(),
  pieces: z.record(id, positiveCount),
  unitPlacementExtensions: z.record(id, z.array(z.enum(['road', 'city', 'monastery', 'field', 'garden']))
    .min(1).refine(types => new Set(types).size === types.length, 'Повторный тип региона')).optional(),
  tiles: z.array(z.strictObject({ id, quantity: positiveCount, features: z.array(featureSchema).min(1),
    garden: z.strictObject({ position: spot, rotation: z.number().min(0).lt(360) }).optional(),
  })),
});

export function parseExpansion(input: unknown, source = 'JSON'): ExpansionDefinition {
  const result = expansionSchema.safeParse(input);
  if (!result.success) {
    const raw = typeof input === 'object' && input !== null ? input : {};
    const label = 'id' in raw && typeof raw.id === 'string' ? raw.id : source;
    const tiles = 'tiles' in raw && Array.isArray(raw.tiles) ? raw.tiles : [];
    const issues = result.error.issues.map(issue => {
      const tile: unknown = issue.path[0] === 'tiles' && typeof issue.path[1] === 'number'
        ? tiles[issue.path[1]]
        : undefined;
      const tileLabel = typeof tile === 'object' && tile !== null && 'id' in tile && typeof tile.id === 'string'
        ? `, тайл «${tile.id}»`
        : '';
      return `${tileLabel} ${issue.path.join('.') || 'корень'}: ${issue.message}`;
    });
    throw new Error(`Набор «${label}»: ${issues.join('; ')}`);
  }

  const expansion = result.data;
  const fail = (path: string, message: string): never => {
    throw new Error(`Набор «${expansion.id}», ${path}: ${message}`);
  };

  if (expansion.id === 'base') {
    if (!expansion.setup) fail('setup.startTileId', 'обязательное поле базового набора');
    if (!Object.prototype.hasOwnProperty.call(expansion.pieces, 'meeple')) fail('pieces.meeple', 'обязательное поле базового набора');
  }
  if (expansion.setup && !expansion.tiles.some(tile => tile.id === expansion.setup?.startTileId)) {
    fail('setup.startTileId', `тайл «${expansion.setup.startTileId}» отсутствует в наборе`);
  }

  for (const tile of expansion.tiles) {
    const featureIds = new Set<string>();
    const cityIds = new Set(tile.features.filter(feature => feature.type === 'city').map(feature => feature.id));
    const ports = new Set<number>();
    for (const feature of tile.features) {
      const path = `тайл «${tile.id}».features.${feature.id}`;
      if (tile.garden && feature.id === GARDEN_REGION_ID) fail(`${path}.id`, 'ID зарезервирован для сада');
      if (featureIds.has(feature.id)) fail(`${path}.id`, 'повторный ID фичи');
      featureIds.add(feature.id);
      if (feature.type === 'city') {
        const range = cityDepthRange(feature, tile.features);
        if (!range || feature.depth === undefined || feature.depth < range[0] || feature.depth > range[1]) {
          fail(`${path}.depth`, range ? `ожидается значение от ${range[0]} до ${range[1]}` : 'неподдерживаемая топология города');
        }
      } else if (feature.depth !== undefined) {
        fail(`${path}.depth`, 'параметр доступен только городу');
      }

      // Пустые порты допустимы, а занятый порт однозначно определяет фичу для стыковки.
      for (const port of feature.ports) {
        if (ports.has(port)) fail(`${path}.ports`, `порт ${port} уже занят`);
        ports.add(port);
      }
      if (feature.adjacentCities?.some(city => !cityIds.has(city))) {
        fail(`${path}.adjacentCities`, 'ссылка должна указывать на город в этом тайле');
      }
    }
  }
  const { id, name, version, description, setup, pieces, tiles, unitPlacementExtensions } = expansion;
  return { id, name, version, description, setup, pieces, tiles, unitPlacementExtensions };
}

/** Применяет правку одной фичи к текущему файлу, включая проверку диапазона по портам. */
export function editBaseCityDepth(input: unknown, current: unknown): unknown {
  const { tileId, featureId, depth, previousDepth } = cityDepthEditSchema.parse(input);
  const base = expansionSchema.parse(current);
  const tile = base.tiles.find(tile => tile.id === tileId);
  const city = tile?.features.find(feature => feature.id === featureId && feature.type === 'city');
  if (base.id !== 'base' || !city) throw new Error('Город отсутствует в базовом наборе');
  if (city.depth !== previousDepth) throw new Error('Глубина в файле изменилась. Дождитесь обновления каталога.');
  city.depth = depth;
  parseExpansion(base);
  return base;
}
