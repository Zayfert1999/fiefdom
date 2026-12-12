/** Координаты дорожных вершин и общий расчёт момента прихода фронта для покрытия и подсветки. */
import { getTileDefinitions } from '@fiefdom/shared/content/tileData';
import type { TileMeshData } from '@/geometry/tile/tileMesh';
import type { RoadCurbSegment } from '@/geometry/tile/roads/roadCurbs';
import type { RoadSurfaceState } from '../roads/roadPlayback';

export const ROAD_SLOTS = Math.max(...getTileDefinitions().map(tile => tile.features.filter(feature => feature.type === 'road').length));
export const ROAD_DELAY_GLSL = /* glsl */ `
  float roadDelay(vec3 state, float axis) {
    // Интерполируется координата оси: место встречи двух фронтов
    // и середина исходного сегмента могут лежать внутри треугольника.
    float travel = abs(state.z);
    float delay = min(state.x + travel * axis, state.y + travel * (1.0 - axis));
    if (state.z < 0.0) delay = min(delay, travel * abs(axis - 0.5));
    return delay;
  }
`;
const cache = new WeakMap<TileMeshData, ReturnType<typeof buildRoadVertexData>>();

function buildRoadVertexData(mesh: TileMeshData, roads: ReadonlyMap<string, RoadCurbSegment>) {
  const slots: string[] = [];
  const coordinates = new Float32Array(mesh.positions.length / 3 * 2);
  for (const group of mesh.groups) {
    const road = group.surface === 'road' ? roads.get(group.featureId) : undefined;
    if (!road?.axisAt) continue;
    let slot = slots.indexOf(group.featureId);
    if (slot < 0) slot = slots.push(group.featureId) - 1;
    if (slot >= ROAD_SLOTS) throw new Error('В меше больше дорог, чем в каталоге тайлов');
    for (let i = group.start; i < group.start + group.count; i++) {
      const vertex = mesh.indices[i];
      if (coordinates[vertex * 2]) continue;
      coordinates[vertex * 2] = slot + 1;
      coordinates[vertex * 2 + 1] = road.length > 0
        ? road.axisAt([mesh.positions[vertex * 3], mesh.positions[vertex * 3 + 2]]) / road.length : 0;
    }
  }
  return { slots, coordinates };
}

export function getRoadVertexData(mesh: TileMeshData, roads?: ReadonlyMap<string, RoadCurbSegment>) {
  if (!roads?.size) return undefined;
  const cached = cache.get(mesh);
  if (cached) return cached;
  const data = buildRoadVertexData(mesh, roads);
  cache.set(mesh, data);
  return data;
}

export function encodeRoadState(state?: RoadSurfaceState): readonly [number, number, number, number] {
  // Отрицательное время кодирует статическое состояние. Активная волна
  // передаёт задержки и время в долях длительности подъёма одного камня.
  if (!state || state === 'complete') return [0, 0, 0, state ? -2 : -1];
  return [...state.wave.surface[state.index], state.wave.initialElapsed() / state.wave.rise];
}
