/** Связывает дорожное строительство с общим фронтом и передаёт подсветке только текущие волны. */
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useGameStore } from '@/state/useGameStore';
import { GEOMETRY_PARAMS } from '@/geometry/config/loadedGeometryParams';
import type { RoadWaveSegment } from '@/geometry/tile/roads/roadWave';
import type { RoadBollardParams } from '@/geometry/tile/roads/curbParams';
import { RENDER_PARAMS, type RoadRenderParams } from '../config/renderParams';
import { getRoadBollardModel, loadRoadBollardModel } from '../models/propModelRegistry';
import { useSurfaceMaterial } from '../materials/surfaceMaterials';
import { applySurfaceVariation } from '../materials/surfaceVariation';
import { useMeshGeometry } from '../tiles/TileMeshObjects';
import { buildRoadRegionVisuals, getBoardRoads, type BoardRoad } from './boardRoads';
import { getWave, roadCompletionStates, roadSurfaceStates, type Wave } from './roadPlayback';

const noRaycast: THREE.Object3D['raycast'] = () => undefined;
const NO_COLORS: readonly string[] = [];

type BollardModel = NonNullable<ReturnType<typeof getRoadBollardModel>>;
type Visuals = ReturnType<typeof buildRoadRegionVisuals>;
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

export const RoadRegion3D = memo(({ segments, colors, bollards, params, model, wave, wireframe = false }: {
  segments: readonly RoadWaveSegment[]; colors: readonly string[]; bollards: RoadBollardParams;
  params: RoadRenderParams; model?: BollardModel; wave?: Wave; wireframe?: boolean;
}) => {
  const effective = model && params.bollards ? colors : NO_COLORS;
  const visuals = useMemo(() => buildRoadRegionVisuals(segments, effective, bollards), [segments, effective, bollards]);
  if (!params.enabled) return null;
  return <>
    {visuals.stones.length > 0 && <RoadStones visuals={visuals} wave={wave} wireframe={wireframe} />}
    {model && visuals.bollards.length > 0 && <RoadBollards model={model} sites={visuals.bollards} wave={wave} wireframe={wireframe} />}
  </>;
});
RoadRegion3D.displayName = 'RoadRegion3D';

const GameRoad = memo(({ road, colorKey, model, wave }: {
  road: BoardRoad; colorKey: string; model?: BollardModel; wave?: Wave;
}) => {
  // Очки игрока обновляются на каждом завершении. Геометрия зависит от
  // последовательности цветов победителей, а не от ссылок на объекты игроков.
  const colors = useMemo(() => colorKey ? colorKey.split('|') : NO_COLORS, [colorKey]);
  return <RoadRegion3D segments={road.segments} colors={colors} params={RENDER_PARAMS.effects.completion.road}
    bollards={GEOMETRY_PARAMS.roadBollards} model={model}
    wave={wave} />;
});
GameRoad.displayName = 'GameRoad';

export function useGameRoadPlayback() {
  const board = useGameStore(s => s.board);
  const manager = useGameStore(s => s.regionManager);
  const queued = useGameStore(s => s.queuedRegionKeys);
  const active = useGameStore(s => s.completionAnimations);
  const params = RENDER_PARAMS.effects.completion.road;
  return useMemo(() => {
    const playback = params.enabled || active.some(({ region }) => region.type === 'road')
      ? getBoardRoads(board, manager).flatMap(road => {
        const running = active.find(({ region }) => region.rootKey === road.rootKey);
        if (!running && queued.includes(road.rootKey)) return [];
        const source = running?.region.closingTileKey;
        const wave = running && source
          ? getWave(road.segments, { source, start: running.startTime }, params) : undefined;
        return [{ road, segments: road.segments, wave }];
      }) : [];
    const roads = params.enabled ? playback.map(road => params.wave ? road : { ...road, wave: undefined }) : [];
    return {
      roads,
      surfaces: roadSurfaceStates(roads),
      completions: roadCompletionStates(playback),
    };
  }, [board, manager, queued, active, params]);
}

export const CompletedRoadsLayer3D = memo(({ roads }: { roads: ReturnType<typeof useGameRoadPlayback>['roads'] }) => {
  const players = useGameStore(s => s.players);
  const bollards = GEOMETRY_PARAMS.roadBollards;
  const playerColors = useMemo(() => new Map(players.map(({ id, color }) => [id, color])), [players]);
  const model = useRoadBollard(RENDER_PARAMS.effects.completion.road.bollards && bollards.enabled && roads.some(({ road }) => road.winners.length));
  return roads.map(({ road, wave }) => {
    const colorKey = road.winners.flatMap(id => playerColors.get(id) ?? []).join('|');
    return <GameRoad key={road.rootKey} road={road} colorKey={colorKey} model={colorKey ? model : undefined} wave={wave} />;
  });
});
CompletedRoadsLayer3D.displayName = 'CompletedRoadsLayer3D';
