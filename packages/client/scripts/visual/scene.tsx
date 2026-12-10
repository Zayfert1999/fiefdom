/** Игровая сцена для проверки строительства и волн завершения при управляемом времени. */
import { createRoot } from 'react-dom/client';
import { getTileModel, loadTileModels } from '@/renderer3d/tiles/tileModelRegistry';
import { loadCityFlagModel, loadRoadBollardModel } from '@/renderer3d/models/propModelRegistry';
import { RENDER_PARAMS } from '@/renderer3d/config/renderParams';
import type { RootState } from '@react-three/fiber';
import {
  Color, Matrix4, Quaternion, Vector3, type BufferGeometry, type Camera, type InstancedMesh, type Mesh,
  type MeshBasicMaterial, type MeshStandardMaterial, type Scene, type ShaderMaterial,
} from 'three';
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import { ANIMATION_TIMING } from '@fiefdom/shared/game/animationTiming';
import { ActionPanel } from '@/ui/game/ActionPanel';
import { GameHUD } from '@/ui/game/GameHUD';
import { syncCssVariables } from '@/theme/cssVariables';
import { GameBoard3D } from '@/renderer3d/board/GameBoard3D';
import { DEFAULT_OFFSET } from '@/renderer3d/camera/cameraPreset';
import { parseFeatureKey } from '@/renderer3d/board/boardMath';
import { getTileDefinition } from '@fiefdom/shared/content/tileData';
import { useGameStore } from '@/state/useGameStore';
import '@/theme/base.css';
import '@/app/App.css';
import { makeFixture, SEED } from './fixture';

const VIEW_DISTANCE = { city: 300, monastery: 210, signpost: 180, well: 180, board: 760, wide: 2600 } as const;
const EPOCH = 1_700_000_000_000;
const TILE_SVG = 'svg[role="img"][viewBox="-50 -50 100 100"]';
const fixture = makeFixture(EPOCH);
let now = EPOCH;
let root: RootState | undefined;
let scoring = false;

// Тестовая сцена управляет и временем анимаций доски, и временем CSS.
Date.now = () => now;
syncCssVariables();
useGameStore.setState(fixture.state);

type Controls = { target: Vector3; update: () => void; enableDamping: boolean; dispatchEvent: (event: { type: 'start' }) => void };
type View = keyof typeof VIEW_DISTANCE;
const settle = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
const cityParts = fixture.completedRegion.featureKeys.map(parseFeatureKey).filter((part) => part !== null);
const scoringFocus = {
  x: cityParts.reduce((sum, part) => sum + part.x, 0) / cityParts.length * TILE_SIZE,
  z: cityParts.reduce((sum, part) => sum + part.y, 0) / cityParts.length * TILE_SIZE,
};
const roadParts = fixture.road.featureKeys.map(parseFeatureKey).filter(part => part !== null);
const roadFocus = {
  x: roadParts.reduce((sum, part) => sum + part.x, 0) / roadParts.length * TILE_SIZE,
  z: roadParts.reduce((sum, part) => sum + part.y, 0) / roadParts.length * TILE_SIZE,
};

const monasteryTile = [...useGameStore.getState().board.values()].find(tile => tile.features.some(f => f.type === 'monastery'));
if (!monasteryTile) throw new Error('Missing monastery in visual fixture');
const monasteryFocus = { x: monasteryTile.x * TILE_SIZE, z: monasteryTile.y * TILE_SIZE };

function inspectPreview(scene: Scene, camera: Camera, canvas: HTMLCanvasElement) {
  const body = scene.getObjectByName('preview-tile') as Mesh<BufferGeometry, MeshStandardMaterial> | undefined;
  const slot = scene.getObjectByName('preview-slot');
  const preview = useGameStore.getState().previewTile;
  if (!body?.parent || !slot || !preview) return null;
  const border = slot.children[1] as Mesh<BufferGeometry, MeshBasicMaterial>;
  const aim = body.localToWorld(new Vector3(0, 3, 0)).project(camera);
  const viewport = canvas.getBoundingClientRect();
  const hatchOpacity = body.parent.children
    .filter((object) => object.name === 'ownership-overlay' && object.visible)
    .map((object) => Number((object as Mesh<BufferGeometry, ShaderMaterial>).material.uniforms.uOpacity.value));
  return {
    rotation: preview.rotation,
    yaw: body.parent.rotation.y,
    slotRotation: slot.getWorldQuaternion(new Quaternion()).toArray(),
    border: border.material.color.getHexString(),
    opacity: border.material.opacity,
    emissive: body.material.emissive.getHex(),
    hatchOpacity,
    pointer: { x: viewport.left + (aim.x + 1) * viewport.width / 2, y: viewport.top + (1 - aim.y) * viewport.height / 2 },
  };
}

function inspect() {
  if (!root) throw new Error('WebGL renderer did not initialize');
  const { gl, scene, camera } = root.get();
  let paintedMeshes = 0;
  const completions: number[] = [];
  const cityOrigins: number[][] = [];
  const roadTimes: number[] = [];
  const monasteryCells = new Set<string>();
  const fieldMaskCells = new Set<string>();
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
      if (geometry.hasAttribute('aPaintColor') && geometry.hasAttribute('aPaintSurface')) paintedMeshes++;
    }
    if (object.name === 'shield-marker' && object.visible) shields++;
    if (object.name === 'last-tile-marker' && 'geometry' in object) {
      markers++;
      const geometry = object.geometry as import('three').BufferGeometry;
      if (object.position.y === 0 && geometry.getAttribute('position').count > 0) groundedMarkers++;
    }
    if ('material' in object) {
      const material = object.material as import('three').ShaderMaterial;
      if (material.customProgramCacheKey?.() === 'surface-structure' && object.visible) structures++;
      if (object.name === 'completion-overlay' && object.visible) {
        completions.push(Number(material.uniforms.uOpacity.value));
        if (material.defines.CITY_COMPLETION) {
          const center = material.uniforms.uCenter.value;
          const origin = object.localToWorld(new Vector3(center.x, 0, center.y));
          cityOrigins.push([origin.x, origin.z]);
        }
        if (material.defines.ROAD_COMPLETION) roadTimes.push(material.uniforms.uRoadTime.value.x);
        if (material.uniforms.uTilePhase.value > 0 && object.parent) {
          const { x, z } = object.parent.position;
          monasteryCells.add(`${x / TILE_SIZE},${z / TILE_SIZE}`);
        }
        if (material.defines.MASKED_FIELD) {
          for (const cell of material.uniforms.uCells.value) if (cell.z > 0) fieldMaskCells.add(`${cell.x},${cell.y}`);
        }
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
    flags: (scene.getObjectByName('city-flag-cloths') as import('three').InstancedMesh | undefined)?.count ?? 0,
    monasteryReady: (scene.getObjectByName('monastery') as Mesh<BufferGeometry, MeshStandardMaterial> | undefined)
      ?.material.customProgramCacheKey() === 'surface-structure',
    paintedMeshes,
    calls: gl.info.render.calls,
    triangles: gl.info.render.triangles,
    dpr: gl.getPixelRatio(),
    exposure: gl.toneMappingExposure,
    preview: inspectPreview(scene, camera, gl.domElement),
    shadowSize, shadowTexel, depthOffset, shields, markers, groundedMarkers, structures, completions, cityOrigins, roadTimes,
    monasteryCells: [...monasteryCells], fieldMaskCells: [...fieldMaskCells],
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
  const previewTile = useGameStore.getState().previewTile;
  let junctionFocus;
  if (view === 'well' || view === 'signpost') {
    const { scene } = root.get();
    const names = view === 'well' ? ['well_open', 'well_bucket', 'well_roof'] : ['signpost'];
    const batch = names.map(name => scene.getObjectByName(name)).find(Boolean) as InstancedMesh | undefined;
    if (!batch?.count) throw new Error('В тестовой сцене отсутствует модель ' + view);
    const instance = new Matrix4();
    batch.getMatrixAt(0, instance);
    junctionFocus = new Vector3().setFromMatrixPosition(instance.premultiply(batch.matrixWorld));
  }
  const focus = showScore ? scoringFocus : previewTile
    ? { x: previewTile.x * TILE_SIZE, z: previewTile.y * TILE_SIZE }
    : view === 'monastery' ? monasteryFocus : junctionFocus ?? { x: 0, z: 0 };
  now = EPOCH + (scoreMs ?? 0);
  controls.enableDamping = false;
  if (previewTile) controls.dispatchEvent({ type: 'start' });
  controls.target.set(focus.x, 0, focus.z);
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

async function roadFrame(status: 'open' | 'queued' | 'active' | 'done', ms: number, overview = false) {
  const { scene, controls: mapControls, camera, advance, clock, gl } = root!.get();
  const controls = mapControls as unknown as Controls;
  const { road } = fixture;
  now = EPOCH + ms;
  useGameStore.setState({
    regionManager: status === 'open' ? fixture.state.regionManager : fixture.roadManager,
    queuedRegionKeys: status === 'queued' ? [road.rootKey] : [],
    completionAnimations: status === 'active' ? [{ region: road, startTime: EPOCH }] : [],
    showRegions: status === 'open' ? fixture.state.showRegions : false,
  });
  await settle();
  controls.dispatchEvent({ type: 'start' });
  controls.enableDamping = false;
  const focus = overview ? { x: 0, z: 0 } : roadFocus;
  controls.target.set(focus.x, 0, focus.z);
  camera.position.set(DEFAULT_OFFSET.x, DEFAULT_OFFSET.y, DEFAULT_OFFSET.z).setLength(overview ? 760 : 310).add(controls.target);
  controls.update();
  const redrawShadows = () => scene.traverse(object => {
    if ('isDirectionalLight' in object && object.castShadow) (object as import('three').DirectionalLight).shadow.needsUpdate = true;
  });
  redrawShadows();
  clock.elapsedTime = 0;
  advance(Math.min(ms, ANIMATION_TIMING.regionMs) / 1000);
  await settle();
  const counts = { plazas: 0, roads: 0, waves: 0, shades: 0, paving: 0, paved: 0 };
  const materials = new Set<number>();
  const terrainPrograms = new Set<string>();
  const stripes = new Set<string>();
  const heights: number[] = [];
  const details: import('three').Object3D[] = [];
  scene.traverse(object => {
    if ('isMesh' in object && object.visible) {
      const { material } = object as Mesh<BufferGeometry, MeshStandardMaterial>;
      for (const entry of Array.isArray(material) ? material : [material]) {
        materials.add(entry.id);
        const key = entry.customProgramCacheKey();
        if (key.startsWith('surface-terrain')) terrainPrograms.add(key);
      }
    }
    if ('isInstancedMesh' in object) {
      const mesh = object as InstancedMesh;
      for (const [name, attribute] of Object.entries(mesh.geometry.attributes)) {
        if (!name.startsWith('aRoadState')) continue;
        for (let i = 0; i < mesh.count; i++) {
          const time = attribute.getW(i);
          if (time === -2) counts.paved++;
          if (time >= 0) counts.paving++;
        }
      }
    }
    if (object.name === 'plaza-curbs') counts.plazas++;
    if (object.name === 'road-curbs') {
      counts.roads++;
      const { customDepthMaterial, geometry } = object as Mesh<BufferGeometry>;
      if (customDepthMaterial && geometry.hasAttribute('aRoadWave')) counts.waves++;
    }
    if (object.name === 'road-bollard-band') {
      const stripe = object as InstancedMesh;
      const color = new Color();
      const matrix = new Matrix4();
      for (let i = 0; i < stripe.count; i++) {
        stripe.getMatrixAt(i, matrix);
        stripe.getColorAt(i, color);
        stripes.add(color.getHexString());
        heights.push(matrix.elements[13]);
      }
    }
    if (['plaza-curbs', 'road-curbs', 'road-bollard-stone', 'road-bollard-band'].includes(object.name)) details.push(object);
  });
  counts.shades = stripes.size;
  const metrics = () => ({ calls: gl.info.render.calls, triangles: gl.info.render.triangles });
  const withDetails = metrics();
  let baseline = withDetails;
  if (overview) {
    details.forEach(object => { object.visible = false; });
    redrawShadows();
    advance(0.1);
    baseline = metrics();
    details.forEach(object => { object.visible = true; });
    redrawShadows();
    advance(0.2);
  }
  return { counts, heights, withDetails, baseline, materials: materials.size, terrainPrograms: [...terrainPrograms],
    roadTimes: inspect().roadTimes };
}

const monasteryCases = new Map<boolean, ReturnType<typeof fixture.monasteryCompletion>>();
async function monasteryFrame(withRoad: boolean, ms: number) {
  const { controls: mapControls, camera, advance, clock } = root!.get();
  const controls = mapControls as unknown as Controls;
  const test = monasteryCases.get(withRoad) ?? fixture.monasteryCompletion(withRoad);
  monasteryCases.set(withRoad, test);
  now = EPOCH + ms;
  useGameStore.setState({
    board: test.board,
    regionManager: test.manager,
    completionAnimations: [{ region: test.region, startTime: EPOCH }],
    showRegions: false,
  });
  await settle();
  controls.enableDamping = false;
  controls.target.set(test.tile.x * TILE_SIZE, 0, test.tile.y * TILE_SIZE);
  camera.position.copy(DEFAULT_OFFSET).setLength(400).add(controls.target);
  controls.update();
  clock.elapsedTime = 0;
  advance(ms / 1000);
  await settle();
  return { ...inspect(), center: `${test.tile.x},${test.tile.y}` };
}

function resetMonasteryFrame() {
  useGameStore.setState({ ...fixture.state, completionAnimations: [] });
}

Object.assign(window, {
  visualCheck: {
    frame, inspect, roadFrame, monasteryFrame, resetMonasteryFrame, ready: () => Boolean(root?.get().controls),
    flagWindFrame: async (time: number) => {
      if (!root) throw new Error('Сцена ещё не готова');
      const { scene, camera, gl, advance } = root.get();
      advance(time);
      await settle();
      // Берём полотно ближе всего к центру экрана, вне панелей HUD.
      // Вторая фаза снимается при той же камере и тех же матрицах башен.
      const flags = scene.getObjectByName('city-flag-cloths') as InstancedMesh;
      const center = flags.geometry.boundingBox!.getCenter(new Vector3());
      const instance = new Matrix4();
      const points = Array.from({ length: flags.count }, (_, i) => {
        flags.getMatrixAt(i, instance);
        return center.clone().applyMatrix4(instance).applyMatrix4(flags.matrixWorld).project(camera);
      });
      const point = points.sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y))[0];
      const rect = gl.domElement.getBoundingClientRect();
      return {
        x: Math.round(rect.left + (1 + point.x) * rect.width / 2) - 18,
        y: Math.round(rect.top + (1 - point.y) * rect.height / 2) - 16,
        width: 36, height: 32, scale: 1,
      };
    },
    startMonasterySelection: async () => {
      const tile = monasteryTile;
      const feature = tile.features.find(f => f.type === 'monastery')!;
      const key = `${tile.x},${tile.y}`;
      const board = new Map(useGameStore.getState().board);
      board.delete(key);
      board.set(key, tile);
      useGameStore.setState({ board, phase: 'placeMeeple', currentTurn: 0 });
      await frame('monastery');
      const { scene, camera, gl } = root!.get();
      const hit = scene.getObjectByName(`hit-${feature.id}`);
      if (!hit) throw new Error('Missing monastery meeple target');
      const marker = hit.parent?.children.flatMap(object => object.children)
        .flatMap(object => object.children)
        .find(object => object.userData.meepleOverlayHit) as Mesh<BufferGeometry, MeshStandardMaterial> | undefined;
      const position = hit.getWorldPosition(new Vector3());
      const point = position.clone().project(camera);
      const rect = gl.domElement.getBoundingClientRect();
      return {
        centered: position.x === monasteryFocus.x && position.z === monasteryFocus.z,
        overlay: marker?.material.depthTest === true && marker.material.depthWrite && !marker.castShadow && marker.renderOrder > 0,
        pointer: { x: rect.left + (point.x + 1) * rect.width / 2, y: rect.top + (1 - point.y) * rect.height / 2 },
      };
    },
    monasterySelection: () => useGameStore.getState().board.get(`${monasteryTile.x},${monasteryTile.y}`)?.meeple,
    confirmMonasteryMarker: async () => {
      const key = `${monasteryTile.x},${monasteryTile.y}`;
      const board = new Map(useGameStore.getState().board);
      const tile = board.get(key);
      if (!tile?.meeple) throw new Error('Missing selected monk');
      board.set(key, { ...tile, meeple: { ...tile.meeple, isTemporary: false } });
      useGameStore.setState({ board });
      await frame('monastery');
      const marker = root!.get().scene.getObjectByProperty('renderOrder', 101) as
        Mesh<BufferGeometry, MeshStandardMaterial> | undefined;
      return marker?.material.depthTest === true && marker.material.depthWrite && marker.material.color.getHexString() === 'ec3131';
    },
    endMonasterySelection: () => useGameStore.setState(fixture.state),
    checkMonasteryPreviewAndPlacement: async () => {
      const { scene, clock, advance } = root!.get();
      const tile = { ...getTileDefinition(monasteryTile.templateId)!, geometrySeed: monasteryTile.geometrySeed };
      const { x, y } = fixture.preview;
      const rotation = monasteryTile.rotation;
      const sharedGeometry = getTileModel('monastery').geometry;
      const modelFor = (name: string) =>
        scene.getObjectByName(name)?.parent?.getObjectByName('monastery') as InstancedMesh | undefined;

      // Открываем предпросмотр монастыря в тестовой клетке, затем проигрываем
      // падение экземпляра с доски и сравниваем ссылки на геометрию модели.
      useGameStore.setState({
        previewTile: { tile, x, y, rotation, displayRotation: rotation, validRotations: [rotation], currentRotationIndex: 0 },
      });
      await frame('monastery');
      const preview = modelFor('preview-tile')?.geometry === sharedGeometry;

      clock.elapsedTime = 0;
      useGameStore.setState({
        previewTile: null,
        placementAnimation: { tile: monasteryTile, meeple: null, startTime: EPOCH },
      });
      await settle();
      advance(0.2);
      const falling = modelFor('placing-tile');
      const fallingY = falling?.parent?.position.y ?? 0;
      advance(0.6);
      const settledY = falling?.parent?.position.y;
      useGameStore.setState({ placementAnimation: null });
      await settle();
      return { preview, placement: falling?.geometry === sharedGeometry && fallingY > 0 && settledY === 0 };
    },
    startPreview: async () => {
      const { tile, x, y, regionManager } = fixture.preview;
      useGameStore.setState({ drawnTile: tile, regionManager });
      useGameStore.getState().startPreview(x, y);
      await settle();
    },
    cancelPreview: () => {
      useGameStore.getState().cancelPreview();
      useGameStore.setState({ drawnTile: fixture.state.drawnTile, regionManager: fixture.state.regionManager });
    },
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
          if (kind === 'surface-terrain') object.castShadow = mode !== 'no-terrain-cast';
          if (kind === 'surface-structure') object.receiveShadow = mode !== 'no-structure-receive';
        }
      });
    },
  },
});

// Тестовая сцена также должна получить метаданные GLB до первого бандла.
await Promise.all([loadTileModels(), RENDER_PARAMS.flags.enabled && loadCityFlagModel(), loadRoadBollardModel()]);
createRoot(document.getElementById('root')!).render(
  <>
    <GameHUD />
    <ActionPanel />
    <GameBoard3D
      onGridClick={() => {}}
      validCells={fixture.validCells}
      onCreated={(state) => { root = state; }}
      frameloop="never"
    />
  </>
);
