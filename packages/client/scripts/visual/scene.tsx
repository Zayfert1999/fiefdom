import { createRoot } from 'react-dom/client';
import type { RootState } from '@react-three/fiber';
import type { Vector3 } from 'three';
import { TILE_SIZE } from '@fiefdom/shared/core/constants';
import { ANIMATION_TIMING } from '@fiefdom/shared/core/animationTiming';
import { ActionPanel } from '@/components/ActionPanel';
import { GameHUD } from '@/components/GameHUD';
import { syncCssVariables } from '@/core/cssVariables';
import { GameBoard3D } from '@/renderer3d/GameBoard3D';
import { RenderProfileProvider } from '@/renderer3d/RenderProfileProvider';
import { DEFAULT_OFFSET } from '@/renderer3d/cameraPreset';
import { parseFeatureKey } from '@/renderer3d/boardMath';
import { useGameStore } from '@/state/useGameStore';
import '@/index.css';
import '@/App.css';
import { makeFixture, SEED } from './fixture';

const VIEW_DISTANCE = { city: 300, board: 760, wide: 2600 } as const;
const EPOCH = 1_700_000_000_000;
const TILE_SVG = 'svg[role="img"][viewBox="-50 -50 100 100"]';
const fixture = makeFixture(EPOCH);
let now = EPOCH;
let root: RootState | undefined;
let scoring = false;

// The dev-only fixture controls both the world animation clock and CSS time.
Date.now = () => now;
syncCssVariables();
useGameStore.setState(fixture.state);

type Controls = { target: Vector3; update: () => void; enableDamping: boolean };
type View = keyof typeof VIEW_DISTANCE;
const settle = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
const cityParts = fixture.completedRegion.featureKeys.map(parseFeatureKey).filter((part) => part !== null);
const scoringFocus = {
  x: cityParts.reduce((sum, part) => sum + part.x, 0) / cityParts.length * TILE_SIZE,
  z: cityParts.reduce((sum, part) => sum + part.y, 0) / cityParts.length * TILE_SIZE,
};

function inspect() {
  if (!root) throw new Error('WebGL renderer did not initialize');
  const { gl, scene, camera } = root.get();
  const meshes: string[] = [];
  const completions: number[] = [];
  const sweepPositions: number[] = [];
  let markers = 0;
  let groundedMarkers = 0;
  let shields = 0;
  let structures = 0;
  let shadowSize = 0;
  let shadowTexel = 0;
  let depthOffset = 0;
  scene.traverse((object) => {
    if ('isMesh' in object && 'geometry' in object) {
      const geometry = object.geometry as import('three').BufferGeometry;
      if (geometry.hasAttribute('color') && object.name !== 'completion-overlay') meshes.push(object.uuid);
    }
    if (object.name === 'shield-marker' && object.visible) shields++;
    if (object.name === 'last-tile-marker' && 'geometry' in object) {
      markers++;
      const geometry = object.geometry as import('three').BufferGeometry;
      if (object.position.y === 0 && geometry.getAttribute('position').count > 0) groundedMarkers++;
    }
    if ('material' in object) {
      const material = object.material as import('three').ShaderMaterial;
      if (material.customProgramCacheKey?.() === 'painterly-structure' && object.visible) structures++;
      if (object.name === 'completion-overlay' && object.visible) {
        completions.push(Number(material.uniforms.uOpacity.value));
        sweepPositions.push(Number(material.uniforms.uSweepPosition.value));
      }
    }
    if ('isDirectionalLight' in object && object.castShadow) {
      const { shadow } = object as import('three').DirectionalLight;
      shadowSize = shadow.map?.width ?? 0;
      shadowTexel = shadowSize > 0 ? (shadow.camera.right - shadow.camera.left) / shadowSize : 0;
      depthOffset = -shadow.bias * (shadow.camera.far - shadow.camera.near);
    }
  });
  const badge = document.querySelector('.board3d-points');
  return {
    seed: SEED,
    tiles: useGameStore.getState().board.size,
    camera: camera.position.toArray(),
    meshes,
    calls: gl.info.render.calls,
    triangles: gl.info.render.triangles,
    dpr: gl.getPixelRatio(),
    exposure: gl.toneMappingExposure,
    shadowSize, shadowTexel, depthOffset, shields, markers, groundedMarkers, structures, completions, sweepPositions,
    badge: badge?.textContent?.trim() ?? null,
    badgeOpacity: badge ? Number(getComputedStyle(badge).opacity) : 0,
    tileColors: [...document.querySelectorAll(`${TILE_SVG} > rect`)].map((rect) => rect.getAttribute('fill')),
  };
}

async function frame(view: View, scoreMs: number | null = null) {
  if (!root) throw new Error('WebGL renderer did not initialize');
  const { controls: mapControls, camera, clock, advance } = root.get();
  const controls = mapControls as unknown as Controls | null;
  if (!controls) throw new Error('Camera controls did not initialize');
  const showScore = scoreMs !== null;
  now = EPOCH + (scoreMs ?? 0);
  controls.enableDamping = false;
  controls.target.set(showScore ? scoringFocus.x : 0, 0, showScore ? scoringFocus.z : 0);
  camera.position.set(DEFAULT_OFFSET.x, DEFAULT_OFFSET.y, DEFAULT_OFFSET.z)
    .setLength(VIEW_DISTANCE[view]).add(controls.target);
  controls.update();

  if (showScore !== scoring) {
    const region = fixture.completedRegion;
    useGameStore.setState({
      completionAnimations: showScore ? [{ region, startTime: EPOCH }] : [],
      ghostMeeples: showScore ? region.meeples.map((meeple) => ({
        ...meeple, id: `visual|${meeple.tileKey}`, regionKey: region.rootKey, points: region.points, status: 'active',
      })) : [],
      players: showScore ? fixture.scoredPlayers : fixture.players,
    });
    scoring = showScore;
  }
  const revealAt = ANIMATION_TIMING.regionMs * ANIMATION_TIMING.scoreRevealFraction;
  useGameStore.setState({
    pendingScore: scoreMs !== null && scoreMs < revealAt
      ? Object.fromEntries(fixture.completedRegion.winners.map((id) => [id, fixture.completedRegion.points]))
      : {},
  });

  await settle();
  clock.elapsedTime = 0;
  const elapsed = scoreMs === null ? 1 : Math.min(scoreMs, ANIMATION_TIMING.regionMs) / 1000;
  for (let i = 1; i <= 4; i++) advance(elapsed * i / 4);
  await settle();
  const points = document.querySelector('.board3d-points');
  for (const animation of points?.getAnimations() ?? []) {
    animation.pause();
    animation.currentTime = scoreMs ?? 0;
  }
  return inspect();
}

Object.assign(window, {
  visualCheck: {
    frame, inspect, ready: () => Boolean(root?.get().controls),
    shadowDiagnostic: (mode: string) => {
      root?.get().scene.traverse((object) => {
        if ('isDirectionalLight' in object && object.castShadow) {
          const { shadow } = object as import('three').DirectionalLight;
          shadow.intensity = mode === 'disabled' ? 0 : 0.87;
          shadow.needsUpdate = true;
        }
        if ('material' in object) {
          const material = object.material as import('three').Material;
          const kind = material.customProgramCacheKey?.();
          if (kind === 'painterly-terrain') object.castShadow = mode !== 'no-terrain-cast';
          if (kind === 'painterly-structure') object.receiveShadow = mode !== 'no-structure-receive';
        }
      });
    },
  },
});

createRoot(document.getElementById('root')!).render(
  <RenderProfileProvider>
    <GameHUD />
    <ActionPanel />
    <GameBoard3D
      onGridClick={() => {}}
      validCells={fixture.validCells}
      onCreated={(state) => { root = state; }}
      frameloop="never"
    />
  </RenderProfileProvider>
);
