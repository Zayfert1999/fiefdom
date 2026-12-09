/** Поднимает волной кладку завершённых дорог и квадратные столбики, установленные в камни. */
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { ANIMATION_TIMING } from '@fiefdom/shared/game/animationTiming';
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import { useGameStore } from '@/state/useGameStore';
import { GEOMETRY_PARAMS } from '@/geometry/config/loadedGeometryParams';
import { roadWaveDistances, type RoadWaveSegment } from '@/geometry/tile/roads/roadWave';
import type { RoadBollardParams } from '@/geometry/tile/roads/curbParams';
import { RENDER_PARAMS, type RoadRenderParams } from '../config/renderParams';
import { getRoadBollardModel, loadRoadBollardModel } from '../models/propModelRegistry';
import { useSurfaceMaterial } from '../materials/surfaceMaterials';
import { applySurfaceVariation } from '../materials/surfaceVariation';
import { useMeshGeometry } from '../tiles/TileMeshObjects';
import { buildRoadRegionVisuals, getBoardRoads, type BoardRoad } from './boardRoads';

const noRaycast: THREE.Object3D['raycast'] = () => undefined;
const NO_COLORS: readonly string[] = [];

type BollardModel = NonNullable<ReturnType<typeof getRoadBollardModel>>;
type Visuals = ReturnType<typeof buildRoadRegionVisuals>;
type RoadAnimation = { readonly source: string } & (
  { readonly start: number; readonly replay?: never } | { readonly replay: number; readonly start?: never }
);
interface Wave {
  readonly stoneTimes: readonly number[];
  readonly rise: number;
  readonly end: number;
  readonly initialElapsed: () => number;
  readonly elapsedAt: (frame: number, delta: number) => number;
}

function getWave(segments: readonly RoadWaveSegment[], visuals: Visuals, animation: RoadAnimation, params: RoadRenderParams): Wave {
  const distanceOf = roadWaveDistances(segments, animation.source);
  const stoneDistances = visuals.stones.map(({ segmentIndex, block }) => distanceOf(segmentIndex, block.axis));
  const farthest = stoneDistances.reduce((max, distance) => Math.max(max, distance), 0);
  const budget = ANIMATION_TIMING.regionMs * params.buildFraction;
  const rise = Math.min(params.riseMs, budget);
  const spreadLimit = Math.min(params.maxSpreadMs, budget - rise);
  const spread = farthest > 0
    ? Math.min(spreadLimit, Math.max(params.minSpreadMs, farthest / (4 * TILE_SIZE) * budget))
    : 0;
  const delay = (distance: number) => farthest > 0 ? distance / farthest * spread : 0;
  const end = spread + rise;
  const start = animation.start;
  const initialElapsed = () => start === undefined ? 0 : THREE.MathUtils.clamp(Date.now() - start, 0, end);
  let elapsed = initialElapsed();
  let previousFrame: number | undefined;
  return {
    stoneTimes: stoneDistances.map(delay), rise, end, initialElapsed,
    elapsedAt(frame, delta) {
      if (frame === previousFrame) return elapsed;
      if (start !== undefined) {
        elapsed = initialElapsed();
      } else if (previousFrame !== undefined) {
        // В песочнице первый кадр должен показать начало волны, даже если
        // подготовка сцены или компиляция шейдеров заняли всё время эффекта.
        elapsed = Math.min(end, elapsed + Math.min(delta, 0.1) * 1000);
      }
      previousFrame = frame;
      return elapsed;
    },
  };
}

function buildWaveMaterials(base: THREE.MeshStandardMaterial, rise: number) {
  const material = base.clone();
  applySurfaceVariation(material, false);
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  const elapsed = { value: 0 };
  // Тот же сдвиг вершин применяется в отрисовке поверхности и карте теней.
  // Оба атрибута постоянны для целого камня, обновляется только uniform времени.
  for (const target of [material, depth]) {
    const compile = target.onBeforeCompile;
    target.customProgramCacheKey = () => 'road-curb-wave';
    target.onBeforeCompile = (shader, renderer) => {
      compile.call(target, shader, renderer);
      shader.uniforms.uRoadElapsed = elapsed;
      shader.uniforms.uRoadRise = { value: rise };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          attribute vec2 aRoadWave;
          uniform float uRoadElapsed;
          uniform float uRoadRise;
        `)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          transformed.y -= aRoadWave.y * (1.0 - smoothstep(0.0, uRoadRise, uRoadElapsed - aRoadWave.x));
        `);
    };
  }
  return { material, depth, elapsed };
}

function RoadFrame({ apply }: { apply: (frame: number, delta: number) => void }) {
  useFrame(({ clock }, delta) => apply(clock.elapsedTime, delta));
  return null;
}

function RoadStones({ visuals, wave, wireframe }: { visuals: Visuals; wave?: Wave; wireframe: boolean }) {
  const geometry = useMeshGeometry(visuals.mesh);
  const base = useSurfaceMaterial('structure', wireframe);
  const rise = wave?.rise;
  const materials = useMemo(() => rise !== undefined ? buildWaveMaterials(base, rise) : undefined, [base, rise]);
  const finished = useRef(false);
  useEffect(() => () => {
    materials?.material.dispose();
    materials?.depth.dispose();
  }, [materials]);
  useLayoutEffect(() => {
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    if (!wave || !materials) return;
    const waveAttribute = geometry.getAttribute('aRoadWave') ??
      new THREE.BufferAttribute(new Float32Array(visuals.mesh.stats.vertices * 2), 2);
    let first = 0;
    let maxDepth = 0;
    visuals.stones.forEach(({ depth }, index) => {
      maxDepth = Math.max(maxDepth, depth);
      const end = visuals.vertexEnds[index];
      for (let i = first; i < end; i++) {
        waveAttribute.setXY(i, wave.stoneTimes[index], depth);
      }
      first = end;
    });
    geometry.setAttribute('aRoadWave', waveAttribute);
    waveAttribute.needsUpdate = true;
    const bounds = geometry.boundingBox!;
    bounds.min.y -= maxDepth;
    geometry.boundingSphere = bounds.getBoundingSphere(new THREE.Sphere());
    materials.elapsed.value = wave.initialElapsed();
    finished.current = materials.elapsed.value === wave.end;
    // Атрибут остаётся у геометрии до её dispose, чтобы Three освобождал
    // буфер вместе с остальными атрибутами. Статический материал его не читает.
  }, [geometry, materials, visuals, wave]);
  const update = (frame: number, delta: number) => {
    if (!materials || !wave || finished.current) return;
    materials.elapsed.value = wave.elapsedAt(frame, delta);
    finished.current = materials.elapsed.value === wave.end;
  };
  return <>
    <mesh name="road-curbs" geometry={geometry} material={materials?.material ?? base} customDepthMaterial={materials?.depth}
      castShadow receiveShadow raycast={noRaycast} />
    {wave && <RoadFrame apply={update} />}
  </>;
}

function RoadBollards({ model, sites, wave, wireframe }: {
  model: BollardModel; sites: Visuals['bollards']; wave?: Wave; wireframe: boolean;
}) {
  const stone = useRef<THREE.InstancedMesh>(null);
  const band = useRef<THREE.InstancedMesh>(null);
  const material = useSurfaceMaterial('structure', wireframe);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const colorMatrices = useMemo(() => sites.map(site => new THREE.Color(site.color)), [sites]);
  const finished = useRef(false);
  const apply = useCallback((body: THREE.InstancedMesh, stripe: THREE.InstancedMesh, elapsed: number) => {
    sites.forEach((site, index) => {
      const { x, y, z, yaw, height, block, depth, stoneIndex } = site;
      const t = wave ? THREE.MathUtils.clamp((elapsed - wave.stoneTimes[stoneIndex]) / wave.rise, 0, 1) : 1;
      const growth = t * t * (3 - 2 * t);
      dummy.position.set(x, y - depth * (1 - growth), z);
      dummy.rotation.set(0, yaw, 0);
      // Основание входит внутрь блока с запасом на изгиб кладки.
      const side = Math.min(block.length, block.width) * 0.8;
      dummy.scale.set(side / model.size.x, height / model.size.y, side / model.size.z);
      dummy.updateMatrix();
      body.setMatrixAt(index, dummy.matrix);
      stripe.setMatrixAt(index, dummy.matrix);
    });
    body.instanceMatrix.needsUpdate = stripe.instanceMatrix.needsUpdate = true;
  }, [dummy, model.size, sites, wave]);
  // Цвета меняются только при перестройке группы. Во время волны обе
  // части получают одну матрицу, в том числе при отрисовке теней.
  useLayoutEffect(() => {
    const body = stone.current, stripe = band.current;
    if (!body || !stripe) return;
    colorMatrices.forEach((color, index) => stripe.setColorAt(index, color));
    if (stripe.instanceColor) stripe.instanceColor.needsUpdate = true;
    const elapsed = wave?.initialElapsed() ?? 0;
    apply(body, stripe, elapsed);
    finished.current = !wave || elapsed === wave.end;
    body.computeBoundingSphere();
    stripe.computeBoundingSphere();
  }, [apply, colorMatrices, wave]);
  const update = (frame: number, delta: number) => {
    if (!wave || finished.current || !stone.current || !band.current) return;
    const elapsed = wave.elapsedAt(frame, delta);
    apply(stone.current, band.current, elapsed);
    finished.current = elapsed === wave.end;
  };
  return <>
    <instancedMesh name="road-bollard-stone" ref={stone} args={[model.stone, undefined, sites.length]} material={material}
      castShadow receiveShadow raycast={noRaycast} frustumCulled={!wave} />
    <instancedMesh name="road-bollard-band" ref={band} args={[model.band, undefined, sites.length]} material={material}
      castShadow receiveShadow raycast={noRaycast} frustumCulled={!wave} />
    {wave && <RoadFrame apply={update} />}
  </>;
}

export function useRoadBollard(enabled: boolean) {
  const [model, setModel] = useState(getRoadBollardModel);
  useEffect(() => {
    if (!enabled || model) return;
    let mounted = true;
    void loadRoadBollardModel().then(result => {
      if (mounted) setModel(result);
    }).catch((error: unknown) => console.error('Не удалось загрузить модель дорожного столбика', error));
    return () => { mounted = false; };
  }, [enabled, model]);
  return enabled ? model : undefined;
}

export const RoadRegion3D = memo(({ segments, colors, bollards, params, model, animation, wireframe = false }: {
  segments: readonly RoadWaveSegment[]; colors: readonly string[]; bollards: RoadBollardParams;
  params: RoadRenderParams; model?: BollardModel; animation?: RoadAnimation; wireframe?: boolean;
}) => {
  const effective = model && params.bollards ? colors : NO_COLORS;
  const visuals = useMemo(() => buildRoadRegionVisuals(segments, effective, bollards), [segments, effective, bollards]);
  const start = animation?.start, source = animation?.source, replay = animation?.replay;
  const wave = useMemo(() => {
    if (source === undefined || !params.wave) return undefined;
    if (start !== undefined) return getWave(segments, visuals, { start, source }, params);
    if (replay !== undefined) return getWave(segments, visuals, { replay, source }, params);
  }, [segments, visuals, start, source, replay, params]);
  if (!params.enabled) return null;
  return <>
    {visuals.stones.length > 0 && <RoadStones visuals={visuals} wave={wave} wireframe={wireframe} />}
    {model && visuals.bollards.length > 0 && <RoadBollards model={model} sites={visuals.bollards} wave={wave} wireframe={wireframe} />}
  </>;
});
RoadRegion3D.displayName = 'RoadRegion3D';

const GameRoad = memo(({ road, colorKey, model, source, start }: {
  road: BoardRoad; colorKey: string; model?: BollardModel; source?: string; start?: number;
}) => {
  // Очки игрока обновляются на каждом завершении. Геометрия зависит от
  // последовательности цветов победителей, а не от ссылок на объекты игроков.
  const colors = useMemo(() => colorKey ? colorKey.split('|') : NO_COLORS, [colorKey]);
  return <RoadRegion3D segments={road.segments} colors={colors} params={RENDER_PARAMS.roads}
    bollards={GEOMETRY_PARAMS.roadBollards} model={model}
    animation={source && start !== undefined ? { source, start } : undefined} />;
});
GameRoad.displayName = 'GameRoad';

export const CompletedRoadsLayer3D = memo(() => {
  const board = useGameStore(s => s.board);
  const manager = useGameStore(s => s.regionManager);
  const players = useGameStore(s => s.players);
  const queued = useGameStore(s => s.queuedRegionKeys);
  const active = useGameStore(s => s.completionAnimations);
  const params = RENDER_PARAMS.roads;
  const bollards = GEOMETRY_PARAMS.roadBollards;
  const roads = useMemo(() => params.enabled ? getBoardRoads(board, manager) : [], [board, manager, params.enabled]);
  const playerColors = useMemo(() => new Map(players.map(({ id, color }) => [id, color])), [players]);
  const model = useRoadBollard(params.enabled && params.bollards && bollards.enabled && roads.some(road => road.winners.length));
  return roads.map(road => {
    const { rootKey } = road;
    const running = active.find(({ region }) => region.rootKey === rootKey);
    if (!running && queued.includes(rootKey)) return null;
    const colorKey = road.winners.flatMap(id => playerColors.get(id) ?? []).join('|');
    return <GameRoad key={rootKey} road={road} colorKey={colorKey} model={colorKey ? model : undefined}
      source={running?.region.closingTileKey} start={running?.startTime} />;
  });
});
CompletedRoadsLayer3D.displayName = 'CompletedRoadsLayer3D';
