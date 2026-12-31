/** Игровая сцена для проверки камеры, миниатюр, завершения регионов и жизненного цикла геометрии. */
import { createPlacedUnit, getPlacedUnits, withPlacedUnits } from '@fiefdom/shared/game/placedUnits';
import { createRoot } from 'react-dom/client';
import { getTileModel, loadTileModels } from '@/renderer3d/tiles/tileModelRegistry';
import { loadCityFlagModel, loadRoadBollardModel } from '@/renderer3d/models/propModelRegistry';
import { TILE_THUMBNAIL_SIZE } from '@/renderer3d/thumbnails/thumbnailCache';
import { createTileThumbnailRenderer } from '@/renderer3d/thumbnails/TileThumbnailRenderer';
import { RENDER_PARAMS } from '@/renderer3d/config/renderParams';
import { GEOMETRY_PARAMS } from '@/geometry/config/loadedGeometryParams';
import type { RootState } from '@react-three/fiber';
import {
  Box3, Color, InstancedMesh, Matrix4, PerspectiveCamera, Quaternion, Vector3, type BufferGeometry, type Camera, type Mesh,
  type MeshBasicMaterial, type MeshStandardMaterial, type Scene, type ShaderMaterial,
} from 'three';
import { AVAILABLE_COLORS, TILE_SIZE } from '@fiefdom/shared/game/constants';
import { ANIMATION_TIMING, RECALL_TIMING } from '@fiefdom/shared/game/animationTiming';
import { GameControls } from '@/ui/game/GameControls';
import { TileThumbnailSession } from '@/ui/tile/TileThumbnail';
import { syncCssVariables } from '@/theme/cssVariables';
import { GameBoard3D } from '@/renderer3d/board/GameBoard3D';
import { BoardVisualOverridesContext } from '@/renderer3d/board/BoardCanvas';
import { rendererStats } from '@/renderer3d/rendererStats';
import type { AOQuality } from '@/renderer3d/config/renderParams';
import { DEFAULT_OFFSET, controlsLimits, equivalentDistance, offsetFromAngles, profileDistance } from '@/renderer3d/camera/cameraMotion';
import { CAMERA_PARAMS } from '@/renderer3d/camera/cameraParams';
import { parseFeatureKey } from '@/renderer3d/board/boardMath';
import { tileYaw } from '@/geometry/tile/tileMesh';
import { fieldSurfaceY, getBoardFieldTerrain } from '@/renderer3d/terrain/fieldTerrain';
import { getTileDefinition } from '@fiefdom/shared/content/tileData';
import { resolveGameContent } from '@fiefdom/shared/content/resolveGameContent';
import { applyTileToBoardAndRM } from '@fiefdom/shared/game/tileUtils';
import { applyMove } from '@fiefdom/shared/game/applyMove';
import { finalizeRegions } from '@fiefdom/shared/game/applyRegions';
import { getPreparedActions } from '@fiefdom/shared/game/moveActions';
import { createScoreBreakdown } from '@fiefdom/shared/game/scoreCategories';
import { RegionManager } from '@fiefdom/shared/game/regionManager';
import { createUnitRegistry } from '@fiefdom/shared/game/unitRegistry';
import { createUnitInventory, getUnitCount, spendUnit } from '@fiefdom/shared/game/unitInventory';
import type { PlacedTile, RegionType } from '@fiefdom/shared/game/types';
import { getUnitModel } from '@/renderer3d/props/meeple/meepleGeometry';
import { useGameStore } from '@/state/useGameStore';
import { useDeviceSettings } from '@/state/graphicsSettings';
import '@/theme/base.css';
import '@/app/App.css';
import { makeCompletionBenchmark, makeDeckBenchmark, makeFixture, SEED } from './fixture';

const VIEW_DISTANCE = { city: 300, monastery: 210, signpost: 180, well: 180, board: 760, wide: 2600 } as const;
const EPOCH = 1_700_000_000_000;
const fixture = makeFixture(EPOCH);
let now = EPOCH;
let root: RootState | undefined;
let scoring = false;
const saveRoot = (state: RootState) => { root = state; };
const boardReady = () => Boolean(root?.get().controls);
const ignoreGridClick = () => {};

interface VisualEffects {
  field?: boolean;
  flat?: number;
  models?: boolean;
  quality?: AOQuality;
  halfRes?: boolean;
  shadows?: boolean;
  mask?: boolean;
}

function renderFixture(effects?: VisualEffects, showBoard = true) {
  // Профиль стенда выбирает AO на устройстве без записи в localStorage.
  if (effects) useDeviceSettings.setState({ ambientOcclusion: !!effects.quality });
  const defaults = RENDER_PARAMS;
  const profile = effects?.quality && { quality: effects.quality, halfRes: effects.halfRes ?? true };
  const overrides = effects ? {
    dynamicShadows: effects.shadows ?? true,
    aoMask: effects.mask ?? false,
    params: {
      ...defaults,
      fieldShading: {
        heightGradient: { ...defaults.fieldShading.heightGradient, enabled: effects.field ?? true },
        flatShadingStrength: effects.flat ?? defaults.fieldShading.flatShadingStrength,
      },
      modelGradient: { ...defaults.modelGradient, enabled: effects.models ?? true },
      ambientOcclusion: {
        ...defaults.ambientOcclusion, enabled: !!profile,
        desktop: profile || defaults.ambientOcclusion.desktop, mobile: profile || defaults.ambientOcclusion.mobile,
      },
    },
  } : null;
  visualRoot.render(
    <BoardVisualOverridesContext.Provider value={overrides}>
      <div className="fief-ui">
        <TileThumbnailSession ownsTurn><GameControls ownsTurn /></TileThumbnailSession>
        {showBoard && <GameBoard3D onGridClick={ignoreGridClick} validCells={fixture.validCells}
          onCreated={saveRoot} frameloop="never" />}
      </div>
    </BoardVisualOverridesContext.Provider>
  );
}

async function setEffects(effects?: VisualEffects) {
  const activationStart = performance.now();
  renderFixture(effects);
  await settle();
  if (effects ? effects.quality : useDeviceSettings.getState().ambientOcclusion) {
    const deadline = performance.now() + 3000;
    while (!root!.get().internal.priority && performance.now() < deadline) await settle();
  }
  const { gl, advance, clock } = root!.get();
  const firstFrameStart = performance.now();
  advance(clock.elapsedTime + 1 / 60);
  return {
    ...rendererStats(gl, 'effects'), firstSubmitMs: performance.now() - firstFrameStart,
    activationMs: performance.now() - activationStart,
  };
}

type EffectScene = 'tile' | 'start' | 'middle' | 'deck' | 'city' | 'fields' | 'motion' | 'final';
let deckBenchmark: ReturnType<typeof makeDeckBenchmark> | undefined;
let completionBenchmark: ReturnType<typeof makeCompletionBenchmark> | undefined;

async function prepareEffectScene(scenario: EffectScene) {
  const begun = performance.now();
  deckBenchmark ??= makeDeckBenchmark();
  const count = { tile: 1, start: 8, middle: 36, deck: 72, city: 72, fields: 72, motion: 72, final: 72 }[scenario];
  const next = deckBenchmark.get(count)!;
  let board = next.newBoard;
  let regionManager = next.newRM;
  const target = new Vector3();
  let distance = count === 1 ? 250 : count === 8 ? 600 : count === 36 ? 1150 : 1600;
  if (scenario === 'city') {
    completionBenchmark ??= makeCompletionBenchmark();
    board = completionBenchmark.board;
    regionManager = completionBenchmark.manager;
    target.set(100, 0, 100);
    distance = 850;
  }
  if (scenario === 'fields') {
    const { regions } = getBoardFieldTerrain(board, null);
    const largest = regions.reduce((a, b) => a.mesh.stats.triangles > b.mesh.stats.triangles ? a : b);
    const { positions } = largest.mesh;
    const bounds = new Box3().setFromArray(positions);
    bounds.getCenter(target);
    target.y = 0;
    distance = 960;
  }
  const finalScoring = scenario === 'final';
  const finalResult = finalScoring ? finalizeRegions(fixture.state.board!, fixture.state.regionManager!,
    fixture.players, fixture.state.content!.scoreCategories) : undefined;
  if (finalResult) {
    board = finalResult.board;
    regionManager = finalResult.regionManager;
  }
  useGameStore.setState({
    board, regionManager, showRegions: false, placementAnimation: null, previewTile: null,
    lastPlacedTiles: new Map(), finalScoringInProgress: finalScoring,
    completionAnimations: finalResult?.regions.map(region => ({ region, startTime: EPOCH, finalScoring: true })) ?? [],
    ghostMeeples: finalResult?.regions.flatMap(region => region.meeples.map(unit => ({
      ...unit, regionKey: region.rootKey, points: region.points, status: 'active' as const,
    }))) ?? [],
  });
  now = EPOCH;
  await settle();
  const { controls: mapControls, camera, advance, clock } = root!.get();
  const controls = mapControls as unknown as Controls;
  controls.enableDamping = false;
  controls.target.copy(target);
  camera.position.copy(DEFAULT_OFFSET).setLength(distance).add(target);
  controls.update();
  clock.elapsedTime = 0;
  advance(0.01);
  return { boardSize: board.size, setupMs: performance.now() - begun };
}

async function sampleEffects(scenario: EffectScene, frames = 16) {
  const { gl, controls: mapControls, camera, advance, clock } = root!.get();
  const controls = mapControls as unknown as Controls;
  const offset = camera.position.clone().sub(controls.target);
  const context = gl.getContext() as WebGL2RenderingContext;
  const timer = context.getExtension('EXT_disjoint_timer_query_webgl2');
  const queries: WebGLQuery[] = [];
  const intervals = [];
  const submitTimes = [];
  const calls = [];
  const triangles = [];
  const up = new Vector3(0, 1, 0);
  const gpuTimes = [];
  const raf = () => new Promise<number>(resolve => requestAnimationFrame(resolve));
  const originalAutoReset = gl.info.autoReset;
  gl.info.autoReset = false;
  let lastFrame = await raf();
  try {
    for (let frame = -3; frame <= frames; frame++) {
      const timestamp = await raf();
      if (frame > 0) intervals.push(timestamp - lastFrame);
      if (frame === frames) break;
      lastFrame = timestamp;
      if (scenario === 'motion') {
        camera.position.copy(offset).applyAxisAngle(up, frame / frames * Math.PI / 3).add(controls.target);
        controls.update();
      }
      if (scenario === 'final') now = EPOCH + 150 + Math.round(600 * Math.max(0, frame) / frames);
      const query = frame >= 0 && timer ? context.createQuery() : null;
      if (query && timer) {
        queries.push(query);
        context.beginQuery(timer.TIME_ELAPSED_EXT, query);
      }
      const begun = performance.now();
      gl.info.reset();
      advance(clock.elapsedTime + 1 / 60);
      if (query && timer) context.endQuery(timer.TIME_ELAPSED_EXT);
      if (frame >= 0) {
        submitTimes.push(performance.now() - begun);
        calls.push(gl.info.render.calls);
        triangles.push(gl.info.render.triangles);
      }
    }
    if (timer && queries.length) {
      const deadline = performance.now() + 2000;
      while (!context.getQueryParameter(queries[queries.length - 1], context.QUERY_RESULT_AVAILABLE)
        && performance.now() < deadline) await raf();
      if (!context.getParameter(timer.GPU_DISJOINT_EXT)) {
        for (const query of queries) if (context.getQueryParameter(query, context.QUERY_RESULT_AVAILABLE)) {
          gpuTimes.push(Number(context.getQueryParameter(query, context.QUERY_RESULT)) / 1e6);
        }
      }
    }
  } finally {
    for (const query of queries) context.deleteQuery(query);
    gl.info.autoReset = originalAutoReset;
    camera.position.copy(offset).add(controls.target);
    controls.update();
  }
  const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const sorted = intervals.slice().sort((a, b) => a - b);
  const mean = average(intervals);
  return {
    ...rendererStats(gl, scenario), frames, mean, p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
    fps: 1000 / mean, submitMs: average(submitTimes), gpuMs: gpuTimes.length ? average(gpuTimes) : null,
    calls: average(calls), triangles: average(triangles),
  };
}

async function measureThumbnails() {
  visualRoot.unmount();
  const begun = performance.now();
  const renderer = await createTileThumbnailRenderer(() => true);
  if (!renderer) throw new Error('Рендерер миниатюр не готов');
  const startupMs = performance.now() - begun;
  try {
    const captures = [];
    for (const id of ['tile_CCRC', 'tile_FFFF-M', 'tile_CFFF']) {
      const start = performance.now();
      const blob = await renderer.capture({ source: 'template', id });
      captures.push({ id, captureMs: performance.now() - start, bytes: blob.size });
    }
    return { startupMs, captures };
  } finally {
    renderer.dispose();
  }
}

async function recoverEffectsContext() {
  const { gl } = root!.get();
  const canvas = gl.domElement;
  const extension = gl.getContext().getExtension('WEBGL_lose_context');
  if (!extension) throw new Error('В визуальном стенде отсутствует WEBGL_lose_context');
  const lost = new Promise(resolve => canvas.addEventListener('webglcontextlost', resolve, { once: true }));
  extension.loseContext();
  await lost;
  await settle();
  const restored = new Promise(resolve => canvas.addEventListener('webglcontextrestored', resolve, { once: true }));
  extension.restoreContext();
  await restored;
  await settle();
}

async function checkEffectsFallback(quality: AOQuality) {
  const direct = await setEffects({});
  const context = root!.get().gl.getContext();
  const getExtension = context.getExtension;
  Object.defineProperty(context, 'getExtension', {
    configurable: true,
    value: (name: string) => name === 'EXT_color_buffer_float' ? null : Reflect.apply(getExtension, context, [name]),
  });
  try {
    const enabled = await setEffects({ quality });
    await setEffects({});
    return { direct, enabled };
  } finally {
    Reflect.deleteProperty(context, 'getExtension');
  }
}

async function checkEffectsBoardLifecycle(quality: AOQuality) {
  useGameStore.setState({ ...fixture.state, completionAnimations: [], ghostMeeples: [], unitActionDraft: null });
  const visits = [];
  for (let visit = 0; visit < 3; visit++) {
    const active = await setEffects({ quality });
    const { gl } = root!.get();
    const context = gl.getContext();
    renderFixture({ quality }, false);
    const deadline = performance.now() + 3000;
    while (!context.isContextLost() && performance.now() < deadline) await settle();
    visits.push({ textures: active.textures, geometries: active.geometries, released: !gl.domElement.isConnected && context.isContextLost() });
    root = undefined;
    renderFixture({ quality });
    while (!boardReady() && performance.now() < deadline + 3000) await settle();
    await frame('city');
  }
  await setEffects({});
  return visits;
}

// Тестовая сцена управляет и временем анимаций доски, и временем CSS.
Date.now = () => now;
syncCssVariables();
useGameStore.setState(fixture.state);

type Controls = { target: Vector3; update: () => void; enableDamping: boolean; dispatchEvent: (event: { type: 'start' | 'end' }) => void };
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

async function startAbbotSelection(kind: 'garden' | 'monastery', tileId?: string, rotation: PlacedTile['rotation'] = 90) {
  const content = resolveGameContent({ expansions: ['abbots'] });
  const definition = getTileDefinition(tileId ?? (kind === 'garden' ? 'tile_CFFF-G' : 'tile_FFFF-M'))!;
  const drawnTile = { id: definition.id, features: definition.features, gardenCenter: definition.garden?.position,
    geometrySeed: `abbot-visual:${definition.id}:${rotation}` };
  const { x, y } = monasteryTile!;
  const key = `${x},${y}`;
  const board = new Map<string, PlacedTile>();
  const regionManager = new RegionManager(createUnitRegistry(content.units));
  const { newBoard, newRM } = applyTileToBoardAndRM(board, regionManager, drawnTile, x, y, rotation);
  const players = fixture.players.map(player => ({ ...player, inventory: createUnitInventory(content.units) }));
  const currentTurn = kind === 'garden' ? 0 : 1;
  const actions = getPreparedActions({
    ok: true, board: newBoard, regionManager: newRM, tileKey: key, placedTile: newBoard.get(key)!,
  }, players[currentTurn]);
  useGameStore.setState({
    content, board: newBoard, players, regionManager: newRM, phase: 'unitAction',
    currentTurn, previewTile: null,
    moveSnapshot: {
      board, drawnTile, deck: [], players, regionManager, previewTileRegionManager: newRM,
      previewTile: { x, y, tile: drawnTile, rotation, displayRotation: rotation, validRotations: [rotation], currentRotationIndex: 0 },
    },
    unitActionDraft: {
      actions, availableTypes: ['meeple', 'abbot'], unitType: kind === 'garden' ? 'meeple' : 'abbot', selected: null,
    },
  });
  const geometry = await getUnitModel('abbot').load();
  await loadTileModels();
  await frame('monastery');
  const { scene, camera, gl } = root!.get();
  const model = scene.getObjectByName(kind) as InstancedMesh;
  const hit = scene.getObjectByName(`hit-${kind}`)!;
  const marker = hit.parent?.getObjectByName('abbot-body') as Mesh;
  const transform = new Matrix4();
  model.getMatrixAt(0, transform);
  const anchor = new Vector3().setFromMatrixPosition(transform.premultiply(model.matrixWorld));
  const aim = hit.getWorldPosition(new Vector3()).project(camera);
  const rect = gl.domElement.getBoundingClientRect();
  return {
    key, anchor: anchor.toArray(),
    aligned: hit.parent!.parent!.getWorldPosition(new Vector3()).distanceTo(anchor) < 0.0001,
    abbot: !!geometry && marker.geometry === geometry,
    overlay: marker.renderOrder === 101 && !marker.castShadow,
    pointer: { x: rect.left + (aim.x + 1) * rect.width / 2, y: rect.top + (1 - aim.y) * rect.height / 2 },
  };
}

async function checkAbbotPlacement(key: string) {
  await settle();
  const state = useGameStore.getState();
  const tile = state.board.get(key)!;
  const [unit] = getPlacedUnits(tile);
  if (!unit) throw new Error('В визуальном сценарии не выбран аббат');
  const { scene, advance, clock } = root!.get();
  const marker = () => scene.getObjectByName('abbot-body') as Mesh<BufferGeometry, MeshStandardMaterial>;
  const inspectMarker = () => ({
    anchor: marker().parent!.parent!.parent!.getWorldPosition(new Vector3()).toArray(),
    color: marker().material.color.getHexString(),
    geometry: marker().geometry === getUnitModel('abbot').getSnapshot(),
  });
  const temporary = inspectMarker();
  useGameStore.setState({ board: new Map(state.board).set(key, withPlacedUnits(tile, [{ ...unit, isTemporary: false }])) });
  await frame('monastery');
  const placed = inspectMarker();
  const figure = marker();
  let materialDisposed = false;
  let geometryDisposed = false;
  const onGeometryDispose = () => { geometryDisposed = true; };
  figure.material.addEventListener('dispose', () => { materialDisposed = true; });
  figure.geometry.addEventListener('dispose', onGeometryDispose);
  const { id: unitId, unitType, featureId, playerId, color, x, y } = unit;
  const featureType: RegionType = featureId === 'garden' ? 'garden' : 'monastery';
  const regionKey = `${key}:${featureId}`;
  const ghost = { unitId, unitType, featureId, playerId, color, x, y, tileKey: key, rotation: tile.rotation, featureType };
  useGameStore.setState({
    board: new Map(state.board).set(key, withPlacedUnits(tile, [])),
    unitActionDraft: null,
    ghostMeeples: [{ ...ghost, regionKey, status: 'active' }],
    completionAnimations: [{ region: { rootKey: regionKey, type: featureType, reason: 'recall',
      isComplete: false, points: 1, winners: [playerId], featureKeys: [regionKey], meeples: [ghost] }, startTime: EPOCH }],
  });
  now = EPOCH + RECALL_TIMING.regionMs * 0.9;
  await settle();
  advance(clock.elapsedTime + 0.1);
  const returning = { ...inspectMarker(), opacity: marker().material.opacity };
  useGameStore.setState({ ...fixture.state, ghostMeeples: [], completionAnimations: [], unitActionDraft: null });
  await frame('monastery');
  figure.geometry.removeEventListener('dispose', onGeometryDispose);
  return {
    unitType, temporary, placed, returning, materialDisposed,
    geometryRetained: !geometryDisposed && figure.geometry === getUnitModel('abbot').getSnapshot(),
    removed: !scene.getObjectByName('abbot-body'),
  };
}

async function startAbbotRecall() {
  const content = resolveGameContent({ expansions: ['abbots'] });
  const definition = getTileDefinition('tile_CFFF-G')!;
  const monastery = getTileDefinition('tile_FFFF-M')!;
  const { x, y } = monasteryTile!;
  const key = `${x},${y}`;
  const player = fixture.players[0];
  const unit = createPlacedUnit({ playerId: player.id, color: player.color, featureId: 'garden', x: 50, y: 50 }, 'abbot');
  const { newBoard, newRM } = applyTileToBoardAndRM(new Map(),
    new RegionManager(createUnitRegistry(content.units)), {
      id: definition.id, features: definition.features, gardenCenter: definition.garden!.position, geometrySeed: 'recall-visual',
    }, x, y, 90);
  newBoard.set(key, withPlacedUnits(newBoard.get(key)!, [unit]));
  newRM.addUnit(`${key}:garden`, player.id, 'abbot');
  useGameStore.setState({
    content, board: newBoard, regionManager: newRM, phase: 'placeTile', currentTurn: 0,
    drawnTile: { id: monastery.id, features: monastery.features, geometrySeed: 'recall-neighbor' }, deck: [],
    players: fixture.players.map((candidate, i) => {
      const inventory = createUnitInventory(content.units);
      return { ...candidate, pointsByCategory: { ...candidate.pointsByCategory, garden: 0 },
        inventory: i === 0 ? spendUnit(inventory, 'abbot') : inventory };
    }),
  });
  const state = useGameStore.getState();
  state.startPreview(x, y + 1);
  state.confirmPreview();
  await frame('monastery');
  return { key, id: unit.id, pointer: abbotRecallPointer(key, unit.id) };
}

function abbotRecallPointer(key: string, id: string) {
  const { scene, camera, gl } = root!.get();
  const target = scene.getObjectByName(`recall-${key}:${id}`);
  if (!target) return null;
  const aim = target.getWorldPosition(new Vector3()).project(camera);
  const rect = gl.domElement.getBoundingClientRect();
  return { x: rect.left + (aim.x + 1) * rect.width / 2, y: rect.top + (1 - aim.y) * rect.height / 2 };
}

// Отдельный сценарий HUD проводит реальные расчёты хода Shared и штатную очередь возврата.
async function unitReserveFrame(step: 'start' | 'meeple' | 'abbot' | 'recall') {
  const content = resolveGameContent({ expansions: ['abbots'] });
  const monastery = getTileDefinition('tile_FFFF-M')!;
  const garden = getTileDefinition('tile_CFFF-G')!;
  const tile = step === 'abbot' ? garden : monastery;
  const drawnTile = { id: tile.id, features: tile.features, gardenCenter: tile.garden?.position, geometrySeed: `hud:${step}` };
  const state = useGameStore.getState();
  if (step === 'start') {
    const { newBoard, newRM } = applyTileToBoardAndRM(new Map(),
      new RegionManager(createUnitRegistry(content.units)), drawnTile, 0, 0, 0);
    state.resetScoreAnimations({
      content, board: newBoard, regionManager: newRM, phase: 'placeTile', currentTurn: 0,
      players: fixture.players.map((player, index) => ({
        ...player, name: index === 1 ? 'Александр-Максимилиан' : player.name,
        inventory: createUnitInventory(content.units), pointsByCategory: createScoreBreakdown(content.scoreCategories),
      })),
    });
    await settle();
    return;
  }
  const unit = getPlacedUnits(state.board.get('0,2'))[0];
  const action = step === 'recall' ? { type: 'recallUnit', tileKey: '0,2', unitId: unit.id } as const
    : { type: 'placeUnit', unitType: step, featureId: step === 'meeple' ? 'monastery' : 'garden' } as const;
  const placement = { x: 0, y: step === 'meeple' ? 1 : step === 'abbot' ? 2 : 3, rotation: 90 } as const;
  const result = applyMove({ ...state, drawnTile }, state.players[0].id, placement, action);
  if (!result.ok) throw new Error(`Не удалось проверить запас: ${step}, ${result.error}`);
  const { board, regionManager, players, regions } = result;
  state.publishWithPresentation({ board, regionManager, players }, { regions });
  await settle();
}

function gardenCompletionCase(recall: boolean) {
  const content = resolveGameContent({ expansions: ['abbots'] });
  const makeTile = (id: string) => {
    const tile = getTileDefinition(id)!;
    return { id, features: tile.features, gardenCenter: tile.garden?.position, geometrySeed: `garden-wave:${id}` };
  };
  const garden = makeTile('tile_CFFF-G');
  const field = makeTile('tile_FFFF-M');
  const city = makeTile('tile_CFFF');
  let board = new Map<string, PlacedTile>();
  let regionManager = new RegionManager(createUnitRegistry(content.units));
  const players = fixture.players.map(player => ({
    ...player, inventory: createUnitInventory(content.units), pointsByCategory: createScoreBreakdown(content.scoreCategories),
  }));
  const player = players[0];
  const unit = createPlacedUnit({ playerId: player.id, color: player.color, featureId: 'garden', x: 50, y: 50 }, 'abbot');
  player.inventory = spendUnit(player.inventory, 'abbot');
  const put = (tile: typeof garden, x: number, y: number, rotation: PlacedTile['rotation']) => {
    const { newBoard, newRM } = applyTileToBoardAndRM(board, regionManager, tile, x, y, rotation);
    board = newBoard;
    regionManager = newRM;
  };
  put(garden, 0, 0, 90);
  put(city, 1, 0, 270);
  for (const [x, y] of [[0, -1], [1, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1]]) put(field, x, y, 0);
  board.set('0,0', withPlacedUnits(board.get('0,0')!, [unit]));
  regionManager.addUnit('0,0:garden', player.id, 'abbot');
  const neighbor = players[1];
  const meeple = createPlacedUnit({ playerId: neighbor.id, color: neighbor.color, featureId: 'monastery', x: 50, y: 50 }, 'meeple');
  board.set('0,1', withPlacedUnits(board.get('0,1')!, [meeple]));
  regionManager.addUnit('0,1:monastery', neighbor.id, 'meeple');
  neighbor.inventory = spendUnit(neighbor.inventory, 'meeple');
  const result = applyMove({ board, regionManager, players, currentTurn: 0, drawnTile: field }, player.id,
    { x: 1, y: 1, rotation: 0 }, recall ? { type: 'recallUnit', tileKey: '0,0', unitId: unit.id } : { type: 'skip' });
  if (!result.ok) throw new Error(result.error);
  const region = result.regions.find(entry => entry.type === 'garden')!;
  if (!region.isComplete || region.points !== 9) throw new Error('В визуальном сценарии сад должен быть окружён');
  return { ...result, region };
}

async function gardenCompletionFrame(recall: boolean, ms: number, active = true) {
  const { board, regionManager, players, region } = gardenCompletionCase(recall);
  const { controls: mapControls, camera, advance, clock, scene } = root!.get();
  const controls = mapControls as unknown as Controls;
  const meeple = region.meeples[0];
  const revealed = ms >= (recall ? RECALL_TIMING : ANIMATION_TIMING).regionMs *
    (recall ? RECALL_TIMING : ANIMATION_TIMING).scoreRevealFraction;
  now = EPOCH + ms;
  useGameStore.setState({
    board, regionManager, players, showRegions: false, phase: 'endTurn', drawnTile: null,
    lastPlacedTiles: new Map(),
    completionAnimations: active ? [{ region, startTime: EPOCH, scoreRevealed: revealed }] : [],
    ghostMeeples: active ? [{ ...meeple, regionKey: region.rootKey, status: 'active', points: 9 }] : [],
  });
  await settle();
  controls.enableDamping = false;
  controls.target.set(0, 0, 0);
  camera.position.copy(DEFAULT_OFFSET).setLength(400).add(controls.target);
  controls.update();
  clock.elapsedTime = 0;
  advance(ms / 1000);
  await settle();
  const { monasteryCells, fieldMaskCells, completions } = inspect();
  const garden = scene.getObjectByName('garden') as InstancedMesh | undefined;
  const abbot = scene.getObjectByName('abbot-body') as Mesh<BufferGeometry, MeshStandardMaterial> | undefined;
  const neighbor = scene.getObjectByName('meeple-body') as Mesh<BufferGeometry, MeshStandardMaterial> | undefined;
  return {
    cells: [...new Set([...monasteryCells, ...fieldMaskCells])], overlays: completions.length,
    garden: garden?.visible && garden.geometry === getTileModel('garden').geometry,
    abbot: abbot?.material.opacity ?? null, glow: abbot?.material.emissiveIntensity ?? null,
    neighboringMeeple: neighbor?.material.opacity === 1,
    points: document.querySelector('.board3d-points')?.textContent ?? null,
  };
}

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
    .map((object) => {
      const { uStripeOpacity, uVisibility, uIntensity } = (object as Mesh<BufferGeometry, ShaderMaterial>).material.uniforms;
      return Number(uStripeOpacity.value) * Number(uVisibility.value) * Number(uIntensity.value);
    });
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
    monasteryCells: [...monasteryCells], fieldMaskCells: [...fieldMaskCells], resources: completionResources().counts,
    badge: badge?.textContent?.trim() ?? null,
    badgeOpacity: badge ? Number(getComputedStyle(badge).opacity) : 0,
    thumbnails: Array.from(document.querySelectorAll<HTMLElement>('[data-thumbnail]'), container => {
      const image = container.querySelector('img');
      return {
        source: container.dataset.thumbnail,
        ready: !!image?.complete && image.naturalWidth === TILE_THUMBNAIL_SIZE &&
          image.naturalHeight === TILE_THUMBNAIL_SIZE && image.src.startsWith('blob:'),
      };
    }),
    templateCount: fixture.state.content?.tiles.length ?? 0,
  };
}

function completionResources() {
  const { gl, scene } = root!.get();
  const overlays: Mesh<BufferGeometry, ShaderMaterial>[] = [];
  const ownership: Mesh<BufferGeometry, ShaderMaterial>[] = [];
  const materials = new Set<number>();
  scene.traverse(object => {
    if (!('isMesh' in object)) return;
    const mesh = object as Mesh<BufferGeometry, ShaderMaterial>;
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) materials.add(material.id);
    if (mesh.name === 'completion-overlay') overlays.push(mesh);
    if (mesh.name === 'ownership-overlay') ownership.push(mesh);
  });
  return {
    overlays, ownership,
    counts: {
      meshes: overlays.length,
      visible: overlays.filter(mesh => mesh.visible).length,
      calls: gl.info.render.calls,
      materials: materials.size,
      programs: gl.info.programs?.length ?? 0,
      gpuGeometries: gl.info.memory.geometries,
    },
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
  if (previewTile) {
    controls.dispatchEvent({ type: 'start' });
    controls.dispatchEvent({ type: 'end' });
  }
  controls.target.set(focus.x, 0, focus.z);
  camera.position.set(DEFAULT_OFFSET.x, DEFAULT_OFFSET.y, DEFAULT_OFFSET.z)
    .setLength(VIEW_DISTANCE[view]).add(controls.target);
  controls.update();

  if (showScore !== scoring) {
    const region = fixture.completedRegion;
    useGameStore.setState({
      completionAnimations: showScore ? [{ region, startTime: EPOCH }] : [],
      ghostMeeples: showScore ? region.meeples.map((meeple) => ({
        ...meeple, regionKey: region.rootKey, points: region.points, status: 'active',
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
  // В портретном кадре сохраняем ширину обзора для сравнения одного набора
  // видимых бордюров и столбиков с тем же кадром при отключённых деталях.
  const aspect = camera instanceof PerspectiveCamera ? camera.aspect : 1;
  const distance = overview ? 760 / Math.min(aspect, 1) : 310;
  camera.position.set(DEFAULT_OFFSET.x, DEFAULT_OFFSET.y, DEFAULT_OFFSET.z).setLength(distance).add(controls.target);
  controls.update();
  const redrawShadows = () => scene.traverse(object => {
    if ('isDirectionalLight' in object && object.castShadow) (object as import('three').DirectionalLight).shadow.needsUpdate = true;
  });
  redrawShadows();
  clock.elapsedTime = 0;
  advance(Math.min(ms, ANIMATION_TIMING.regionMs) / 1000);
  await settle();
  const counts = { junctions: 0, roads: 0, waves: 0, shades: 0, paving: 0, paved: 0 };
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
    if ('isMesh' in object) {
      const mesh = object as Mesh<BufferGeometry>;
      for (const [name, attribute] of Object.entries(mesh.geometry.attributes)) {
        if (!name.startsWith('aRoadState')) continue;
        // У игровых тайлов покрытие записано на вершинах, у батчей — на экземплярах.
        const count = mesh instanceof InstancedMesh ? mesh.count : attribute.count;
        for (let i = 0; i < count; i++) {
          const time = attribute.getW(i);
          if (time === -2) counts.paved++;
          if (time >= 0) counts.paving++;
        }
      }
    }
    if (object.name === 'junction-curbs') counts.junctions++;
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
    if (['junction-curbs', 'road-curbs', 'road-bollard-stone', 'road-bollard-band'].includes(object.name)) details.push(object);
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
    roadTimes: inspect().roadTimes, completionMeshes: completionResources().counts.meshes };
}

const monasteryCases = new Map<boolean, ReturnType<typeof fixture.monasteryCompletion>>();
const watchedMonasteryGeometries = new Map<BufferGeometry, () => void>();
const disposedMonasteryGeometries = new Set<BufferGeometry>();

async function monasteryFrame(withRoad: boolean, ms: number, active = true) {
  const { controls: mapControls, camera, advance, clock } = root!.get();
  const controls = mapControls as unknown as Controls;
  const test = monasteryCases.get(withRoad) ?? fixture.monasteryCompletion(withRoad);
  monasteryCases.set(withRoad, test);
  now = EPOCH + ms;
  useGameStore.setState({
    board: test.board,
    regionManager: test.manager,
    completionAnimations: active ? [{ region: test.region, startTime: EPOCH }] : [],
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
  const { overlays, ownership } = completionResources();
  const centerRoadTinted = overlays.some(mesh => mesh.visible
    && mesh.parent?.position.x === test.tile.x * TILE_SIZE && mesh.parent.position.z === test.tile.y * TILE_SIZE
    && mesh.material.uniforms.uTilePhase.value > 0 && !mesh.material.defines.ROAD_COMPLETION);
  if (active && watchedMonasteryGeometries.size === 0) {
    for (const { geometry } of overlays) {
      if (watchedMonasteryGeometries.has(geometry)) continue;
      const onDispose = () => { disposedMonasteryGeometries.add(geometry); };
      geometry.addEventListener('dispose', onDispose);
      watchedMonasteryGeometries.set(geometry, onDispose);
    }
  }
  let retainedShared = 0, retainedUnshared = 0;
  if (!active && watchedMonasteryGeometries.size) {
    // Удалённая поверхность может оставаться в общем кэше, пока штриховка
    // использует ту же пару буферов позиции и нормали.
    for (const [geometry, onDispose] of watchedMonasteryGeometries) {
      geometry.removeEventListener('dispose', onDispose);
      if (disposedMonasteryGeometries.has(geometry)) continue;
      if (ownership.some(mesh => mesh.geometry.getAttribute('position') === geometry.getAttribute('position'))) retainedShared++;
      else retainedUnshared++;
    }
    watchedMonasteryGeometries.clear();
    disposedMonasteryGeometries.clear();
  }
  return { ...inspect(), centerRoadTinted, retainedShared, retainedUnshared, center: `${test.tile.x},${test.tile.y}` };
}

function resetMonasteryFrame() {
  useGameStore.setState({ ...fixture.state, completionAnimations: [] });
}

async function benchmarkCompletion(kind: 'city' | 'road') {
  const { controls: mapControls, camera, advance, clock } = root!.get();
  const controls = mapControls as unknown as Controls;
  const benchmark = makeCompletionBenchmark();
  const region = benchmark[kind];
  const completion = { region, startTime: EPOCH };
  useGameStore.setState({ board: benchmark.board, regionManager: benchmark.manager, showRegions: true });
  const sample = async (ms: number, active: boolean, withOwnership = true) => {
    now = EPOCH + ms;
    useGameStore.setState({
      completionAnimations: active ? [completion] : [],
      visibleFeatureTypes: withOwnership ? [kind] : [],
    });
    await settle();
    controls.dispatchEvent({ type: 'start' });
    controls.enableDamping = false;
    if (kind === 'road') controls.target.set(500, 0, 550);
    else controls.target.set(100, 0, 100);
    camera.position.copy(DEFAULT_OFFSET).setLength(kind === 'road' ? 1400 : 780).add(controls.target);
    controls.update();
    clock.elapsedTime = 0;
    advance(ms / 1000 + 0.1);
    await settle();
    return completionResources();
  };

  const baseline = (await sample(0, false)).counts;
  const first = await sample(kind === 'city' ? 680 : 150, true);
  const shared = first.overlays.find(mesh => first.ownership.some(hatch => hatch.geometry === mesh.geometry));
  if (!shared) throw new Error('Волна и штриховка должны использовать общий меш');
  const geometry = shared.geometry;
  const coordinate = geometry.getAttribute('aRoadCoord');
  if (kind === 'road' && !coordinate) throw new Error('В дорожной геометрии отсутствует aRoadCoord');
  const track = { geometry: 0, materials: 0 };
  const onGeometryDispose = () => { track.geometry++; };
  geometry.addEventListener('dispose', onGeometryDispose);
  first.overlays.forEach(mesh => mesh.material.addEventListener('dispose', () => { track.materials++; }));

  const withoutOwnership = await sample(700, true, false);
  const completionKept = withoutOwnership.overlays.some(mesh => mesh.geometry === geometry);
  await sample(800, true);
  const repeatedBaseline = [];
  const repeatedActive = [];
  let ownershipKept = true, coordinateKept = true;
  for (let i = 0; i < 3; i++) {
    const settled = await sample(ANIMATION_TIMING.regionMs, false);
    ownershipKept &&= settled.ownership.some(mesh => mesh.geometry === geometry);
    repeatedBaseline.push(settled.counts);
    if (i === 2) break;
    const replay = await sample(kind === 'city' ? 680 : 150, true);
    coordinateKept &&= replay.overlays.some(mesh => mesh.geometry === geometry && mesh.geometry.getAttribute('aRoadCoord') === coordinate);
    repeatedActive.push(replay.counts);
  }
  const disposedWhileShared = track.geometry;
  await sample(ANIMATION_TIMING.regionMs, false, false);
  geometry.removeEventListener('dispose', onGeometryDispose);
  resetMonasteryFrame();
  return {
    baseline, active: first.counts, repeatedBaseline, repeatedActive, completionKept, ownershipKept, coordinateKept,
    disposedWhileShared, disposedAfterLastUser: track.geometry, disposedMaterials: track.materials,
    features: region.featureKeys.length, settledRoads: benchmark.settledRoads,
  };
}

async function markerFrame(ms: number, topDown: boolean, distance: number, showRegions: boolean) {
  const { board, regionManager, content } = useGameStore.getState();
  const near = [...board.entries()].sort(([, a], [, b]) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y));
  const selected = new Set(['0,0', '1,0']);
  const add = (match: (tile: PlacedTile, key: string) => boolean) => {
    const entry = near.find(([key, tile]) => !selected.has(key) && match(tile, key));
    if (!entry) throw new Error('В визуальной доске не найден тайл для маркера');
    selected.add(entry[0]);
  };
  add((tile, key) => tile.features.some(f => f.type === 'city' && !regionManager.getMetadata(`${key}:${f.id}`)?.isComplete));
  add(tile => tile.templateId === 'tile_FRRR' || tile.templateId === 'tile_RRRR');
  add(tile => tile.features.some(f => f.type === 'monastery'));
  const keys = [...selected];
  now = EPOCH + ms;
  useGameStore.setState({
    showRegions,
    content: content?.scoreCategories.some(({ id }) => id === 'field')
      ? content : resolveGameContent({ expansions: ['farmers'] }),
    lastPlacedTiles: new Map(keys.map((key, index) => {
      const { x, y } = board.get(key)!;
      return [`marker-${index}`, { x, y, color: AVAILABLE_COLORS[index] }];
    })),
    tileMarkerStarts: new Map([[keys[0], EPOCH]]),
  });
  await settle();
  const { camera, controls, scene, clock, advance } = root!.get();
  if (!(camera instanceof PerspectiveCamera)) throw new Error('Требуется PerspectiveCamera');
  const map = controls as unknown as Controls;
  const profile = CAMERA_PARAMS.views[topDown ? 'topDown' : 'perspective'];
  Object.assign(map, controlsLimits(profile));
  map.enableDamping = false;
  map.target.set(0, 0, 0);
  const offset = offsetFromAngles(profile.pitchDeg, profile.yawDeg, profileDistance(distance, profile.fov));
  camera.fov = profile.fov;
  camera.updateProjectionMatrix();
  camera.position.set(offset.x, offset.y, offset.z);
  map.update();
  // Отдельно завершаем переход штриховки. Время маркера остаётся на точном кадре ms.
  advance(clock.elapsedTime + 1);
  const markers: Array<{ key: string; material: string; geometry: string; edge: number; opacity: number }> = [];
  let hatches = 0;
  scene.traverse(object => {
    if (object.name === 'ownership-overlay' && object.visible) hatches++;
    if (object.name !== 'last-tile-marker') return;
    const { material, geometry, position } = object as Mesh<BufferGeometry, ShaderMaterial>;
    markers.push({
      key: `${position.x / TILE_SIZE},${position.z / TILE_SIZE}`,
      material: material.uuid,
      geometry: geometry.uuid,
      edge: material.uniforms.cornerEdge.value,
      opacity: material.uniforms.revealOpacity.value,
    });
  });
  return { markers, hatches, topDown: camera.position.y / camera.position.length() > 0.99 };
}

Object.assign(window, {
  visualCheck: {
    frame, inspect, setEffects, prepareEffectScene, sampleEffects, measureThumbnails, recoverEffectsContext, checkEffectsFallback,
    checkEffectsBoardLifecycle,
    markerFrame, roadFrame, monasteryFrame, gardenCompletionFrame, resetMonasteryFrame, benchmarkCompletion, ready: boardReady,
    meepleMeshes: () => {
      const meshes: Mesh<BufferGeometry, MeshStandardMaterial>[] = [];
      root?.get().scene.traverse(node => {
        if (node.name === 'meeple-body') meshes.push(node as Mesh<BufferGeometry, MeshStandardMaterial>);
      });
      return {
        triangles: meshes.map(({ geometry }) => (geometry.index?.count ?? geometry.getAttribute('position').count) / 3),
        sharedGeometry: new Set(meshes.map(mesh => mesh.geometry)).size === 1,
        separateMaterials: new Set(meshes.map(mesh => mesh.material)).size === meshes.length,
        colors: meshes.map(mesh => mesh.material.color.getHexString()),
        opacities: meshes.map(mesh => mesh.material.opacity),
      };
    },
    cameraFrame: async (seconds: number) => {
      await settle();
      const { camera, controls, clock, advance } = root!.get();
      if (!(camera instanceof PerspectiveCamera)) throw new Error('Требуется PerspectiveCamera');
      if (seconds > 0) advance(clock.elapsedTime + seconds);
      const target = (controls as unknown as Controls).target;
      const distance = camera.position.distanceTo(target);
      return { distance: equivalentDistance(distance, camera.fov), fov: camera.fov,
        target: target.toArray(), pitch: Math.asin((camera.position.y - target.y) / distance) * 180 / Math.PI };
    },
    cameraGround: (x: number, y: number) => {
      const { camera, gl } = root!.get();
      const { left, top, width, height } = gl.domElement.getBoundingClientRect();
      const ray = new Vector3(2 * (x - left) / width - 1, 1 - 2 * (y - top) / height, 0).unproject(camera).sub(camera.position);
      return camera.position.clone().addScaledVector(ray, -camera.position.y / ray.y).toArray();
    },
    cameraPhase: (phase: 'placeTile' | 'unitAction' | 'endTurn') => useGameStore.setState({ phase }),
    cameraCompletion: (next: boolean) => {
      const { completedRegion, road } = fixture;
      // Два региона одного действия и следующий пакет, пока первый ещё
      // показывается. Старые события повторно подаём с новым массивом.
      const otherCity = {
        ...completedRegion, rootKey: 'next-city',
        featureKeys: [...useGameStore.getState().board.keys()].map(cell => cell + ':city1'),
      };
      useGameStore.setState({
        completionAnimations: [{ region: completedRegion, startTime: EPOCH }],
        scoreAnimationBatch: next ? [completedRegion, road, otherCity] : [completedRegion, road],
      });
    },
    cameraDistance: () => {
      const { camera, controls } = root!.get();
      return camera.position.distanceTo((controls as unknown as Controls).target);
    },
    natureFrame: async (enabled: boolean) => {
      GEOMETRY_PARAMS.nature.enabled = enabled;
      const { board } = useGameStore.getState();
      useGameStore.setState({ board: new Map(board) });
      await frame('wide');
      const { gl, scene, camera } = root!.get();
      const batches: InstancedMesh[] = [];
      const geometryIds = new Set<number>();
      const materialIds = new Set<number>();
      scene.traverseVisible(object => {
        if (!('isMesh' in object)) return;
        const mesh = object as Mesh<BufferGeometry, MeshStandardMaterial>;
        geometryIds.add(mesh.geometry.id);
        for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) materialIds.add(material.id);
        if (object instanceof InstancedMesh && object.name.startsWith('nature:')) batches.push(object);
      });
      // Тот же кадр с тенями для обоих вариантов, вне зависимости от того,
      // инвалидировал ли свет свою карту при обновлении состояния.
      scene.traverse(object => {
        if ('isDirectionalLight' in object) (object as import('three').DirectionalLight).shadow.needsUpdate = true;
      });
      gl.render(scene, camera);
      return {
        tiles: board.size, calls: gl.info.render.calls, triangles: gl.info.render.triangles,
        gpuGeometries: gl.info.memory.geometries, sceneGeometries: geometryIds.size,
        materials: materialIds.size, programs: gl.info.programs?.length ?? 0,
        models: batches.map(batch => ({ name: batch.name, count: batch.count, geometry: batch.geometry.id })).sort(
          (a, b) => a.name.localeCompare(b.name)),
      };
    },
    checkNaturePlacement: async () => {
      const { scene, advance } = root!.get();
      const board = useGameStore.getState().board;
      const signature = (root: import('three').Object3D, transform: Matrix4, filter: (m: Matrix4) => boolean,
        skip?: import('three').Object3D | null) => {
        const values: string[] = [];
        const matrix = new Matrix4();
        root.traverse(object => {
          if (!(object instanceof InstancedMesh) || !object.name.startsWith('nature:') || object.parent === skip) return;
          for (let i = 0; i < object.count; i++) {
            object.getMatrixAt(i, matrix);
            matrix.premultiply(transform);
            if (!filter(matrix)) continue;
            // Сравниваем XZ, ориентацию и масштаб. Поверхность одиночного
            // превью и сшитого региона доски имеют разную триангуляцию.
            const fields = [0, 2, 8, 10, 12, 14].map(index => Math.round(matrix.elements[index] * 1000));
            values.push(`${object.name}:${fields.join(',')}`);
          }
        });
        return values.sort();
      };
      for (const tile of [...board.values()].sort((a, b) => b.rotation - a.rotation)) {
        const { geometrySeed } = tile;
        if (!geometrySeed) throw new Error('В визуальном стенде отсутствует зерно экземпляра');
        const x = tile.x * TILE_SIZE, z = tile.y * TILE_SIZE;
        const inCell = ({ elements }: Matrix4) =>
          Math.abs(elements[12] - x) < TILE_SIZE / 2 && Math.abs(elements[14] - z) < TILE_SIZE / 2;
        const stay = signature(scene, new Matrix4(), inCell);
        if (stay.length === 0) continue;
        const toBoard = new Matrix4().makeRotationY(tileYaw(tile.rotation)).setPosition(x, 0, z);
        const read = (name: string) => {
          const group = scene.getObjectByName(name)?.parent;
          return group ? signature(group, toBoard, () => true) : [];
        };
        useGameStore.setState({
          previewTile: {
            tile: { id: tile.templateId, features: getTileDefinition(tile.templateId)!.features, geometrySeed },
            x: tile.x, y: tile.y, rotation: tile.rotation, displayRotation: tile.rotation,
            validRotations: [tile.rotation], currentRotationIndex: 0,
          },
        });
        await settle();
        const preview = read('preview-tile');
        useGameStore.setState({ previewTile: null, placementAnimation: { tile, units: [], startTime: EPOCH } });
        await settle();
        advance(0.2);
        const falling = read('placing-tile');
        const duplicated = signature(scene, new Matrix4(), inCell, scene.getObjectByName('placing-tile')?.parent).length;
        useGameStore.setState({ placementAnimation: null });
        await settle();
        return { stay, preview, falling, duplicated };
      }
      throw new Error('В тестовой партии нет природных пропсов');
    },
    checkNatureBatchLifecycle: async () => {
      const { scene, gl } = root!.get();
      const { board } = useGameStore.getState();
      const batches = () => {
        const result = new Map<string, InstancedMesh>();
        scene.traverse(object => {
          if (object instanceof InstancedMesh && object.name.startsWith('nature:')) result.set(object.name, object);
        });
        return result;
      };
      const read = () => [...batches()].flatMap(([name, batch]) => {
        const matrix = new Matrix4();
        return Array.from({ length: batch.count }, (_, i) => {
          batch.getMatrixAt(i, matrix);
          const [x, y, z] = matrix.elements.slice(12, 15);
          const cell = `${Math.round(x / TILE_SIZE)},${Math.round(z / TILE_SIZE)}`;
          const pose = `${name}:${[0, 2, 8, 10, 12, 14].map(index => matrix.elements[index]).join(',')}`;
          return { cell, pose, x, y, z, batch, matrix: matrix.clone() };
        });
      });
      const original = read();
      const candidates = [...new Set(original.map(item => item.cell))]
        .filter(key => board.get(key)?.features.every(feature => feature.type === 'field' || feature.type === 'road'))
        .slice(0, 3);
      if (candidates.length < 3) throw new Error('В тестовой партии мало подходящих тайлов');
      const placed = new Map(board);
      for (const key of candidates) placed.delete(key);
      const checked = new Set<InstancedMesh>();
      const retired = new Set<InstancedMesh>();
      const disposed = new Set<InstancedMesh>();
      const shared = batches();
      const steps: { instances: number; batches: number }[] = [];
      let matrices = true, bounds = true, resources = true, maxError = 0;
      try {
        for (const key of [null, ...candidates]) {
          if (key !== null) placed.set(key, board.get(key)!);
          const previous = batches();
          for (const mesh of previous.values()) {
            if (checked.has(mesh)) continue;
            checked.add(mesh);
            mesh.addEventListener('dispose', () => disposed.add(mesh));
          }
          const currentBoard = new Map(placed);
          useGameStore.setState({ board: currentBoard });
          await settle();
          const current = batches();
          for (const [name, mesh] of previous) if (current.get(name) !== mesh) retired.add(mesh);
          for (const [name, mesh] of current) {
            const initial = shared.get(name);
            resources &&= mesh.geometry === initial?.geometry && mesh.material === initial?.material;
          }
          const samples = read();
          const expected = original.filter(item => placed.has(item.cell)).map(item => item.pose).sort();
          matrices &&= JSON.stringify(samples.map(item => item.pose).sort()) === JSON.stringify(expected);
          const terrain = getBoardFieldTerrain(currentBoard, null);
          for (const { batch, matrix, x, y, z } of samples) {
            const sphere = batch.geometry.boundingSphere?.clone().applyMatrix4(matrix);
            const outer = batch.boundingSphere;
            bounds &&= !!sphere && !!outer && sphere.center.distanceTo(outer.center) + sphere.radius <= outer.radius + 1e-4;
            const ground = fieldSurfaceY(terrain, x, z);
            const scale = new Vector3().setFromMatrixScale(matrix).x / TILE_SIZE;
            const sink = (batch.name.startsWith('nature:tree_') ? 0.3 : 0.65) * scale;
            maxError = Math.max(maxError, ground === null ? Infinity : Math.abs(y + sink - ground));
          }
          steps.push({ instances: samples.length, batches: current.size });
        }
        await settle();
        return { steps, matrices, bounds, resources, maxError, retired: retired.size,
          disposed: [...retired].filter(mesh => disposed.has(mesh)).length, programs: gl.info.programs?.length ?? 0 };
      } finally {
        useGameStore.setState({ board });
        await settle();
      }
    },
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
    startAbbotSelection, checkAbbotPlacement, unitReserveFrame,
    async checkAllGardenPreviews() {
      const gardens = resolveGameContent({ expansions: ['abbots'] }).tiles.filter(tile => tile.garden);
      const failures = [];
      for (const tile of gardens) {
        for (const rotation of [0, 90, 180, 270] as const) {
          const preview = await startAbbotSelection('garden', tile.id, rotation);
          if (!preview.aligned || !preview.abbot || !preview.overlay) failures.push({ tile: tile.id, rotation });
        }
      }
      return { gardens: gardens.length, failures };
    },
    startAbbotRecall, abbotRecallPointer,
    abbotDraft: () => useGameStore.getState().unitActionDraft,
    abbotRecallResult: (key: string) => {
      const { players, board } = useGameStore.getState();
      return { garden: players[0].pointsByCategory.garden, reserve: getUnitCount(players[0].inventory, 'abbot'),
        units: getPlacedUnits(board.get(key)).length };
    },
    endAbbotRecall: async () => {
      useGameStore.getState().resetScoreAnimations({ ...fixture.state, moveSnapshot: null, unitActionDraft: null,
        localMoveAcceptedAt: null, previewTile: null });
      await frame('monastery');
    },
    hasSelectedAbbot: (key: string) => getPlacedUnits(useGameStore.getState().board.get(key))
      .some(unit => unit.unitType === 'abbot' && unit.isTemporary),
    startMonasterySelection: async () => {
      const tile = monasteryTile;
      const feature = tile.features.find(f => f.type === 'monastery')!;
      const key = `${tile.x},${tile.y}`;
      const board = new Map(useGameStore.getState().board);
      board.delete(key);
      const state = useGameStore.getState();
      const definition = getTileDefinition(tile.templateId)!;
      const drawnTile = { id: tile.templateId, features: definition.features, geometrySeed: tile.geometrySeed ?? tile.templateId };
      const moveSnapshot = {
        board, drawnTile, deck: state.deck, players: state.players, regionManager: state.regionManager,
        previewTileRegionManager: state.regionManager,
        previewTile: {
          x: tile.x, y: tile.y, tile: drawnTile, rotation: tile.rotation, displayRotation: tile.rotation,
          validRotations: [tile.rotation], currentRotationIndex: 0,
        },
      };
      useGameStore.setState({
        board: new Map(board).set(key, tile), phase: 'unitAction', currentTurn: 0, moveSnapshot,
        unitActionDraft: {
          actions: [{ type: 'placeUnit', unitType: 'meeple', featureId: feature.id }],
          availableTypes: ['meeple'], unitType: 'meeple', selected: null,
        },
      });
      await frame('monastery');
      const { scene, camera, gl } = root!.get();
      const hit = scene.getObjectByName(`hit-${feature.id}`);
      if (!hit) throw new Error('Missing monastery meeple target');
      const marker = hit.parent?.getObjectByName('meeple-body') as Mesh<BufferGeometry, MeshStandardMaterial> | undefined;
      const position = hit.getWorldPosition(new Vector3());
      const point = position.clone().project(camera);
      const rect = gl.domElement.getBoundingClientRect();
      return {
        centered: position.x === monasteryFocus.x && position.z === monasteryFocus.z,
        overlay: marker?.material.depthTest === true && marker.material.depthWrite && !marker.castShadow && marker.renderOrder > 0,
        pointer: { x: rect.left + (point.x + 1) * rect.width / 2, y: rect.top + (1 - point.y) * rect.height / 2 },
      };
    },
    monasterySelection: () => getPlacedUnits(useGameStore.getState().board.get(`${monasteryTile.x},${monasteryTile.y}`))[0],
    confirmMonasteryMarker: async () => {
      const key = `${monasteryTile.x},${monasteryTile.y}`;
      const board = new Map(useGameStore.getState().board);
      const tile = board.get(key);
      if (!tile || !getPlacedUnits(tile)[0]) throw new Error('Missing selected monk');
      board.set(key, withPlacedUnits(tile, getPlacedUnits(tile).map(unit => ({ ...unit, isTemporary: false }))));
      useGameStore.setState({ board });
      await frame('monastery');
      const marker = root!.get().scene.getObjectByProperty('renderOrder', 101) as
        Mesh<BufferGeometry, MeshStandardMaterial> | undefined;
      return marker?.material.depthTest === true && marker.material.depthWrite && marker.material.color.getHexString() === 'ec3131';
    },
    endMonasterySelection: () => useGameStore.setState({ ...fixture.state, unitActionDraft: null }),
    checkMonasteryPreviewAndPlacement: async () => {
      const { scene, clock, advance } = root!.get();
      const { templateId: id, geometrySeed } = monasteryTile;
      if (!geometrySeed) throw new Error('В визуальном стенде отсутствует зерно монастыря');
      const tile = { id, features: getTileDefinition(id)!.features, geometrySeed };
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
        placementAnimation: { tile: monasteryTile, units: [], startTime: EPOCH },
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
          if (kind === 'surface-terrain' || kind === 'surface-field') object.castShadow = mode !== 'no-terrain-cast';
          if (kind === 'surface-structure') object.receiveShadow = mode !== 'no-structure-receive';
        }
      });
    },
  },
});

// Тестовая сцена также должна получить метаданные GLB до первого бандла.
await Promise.all([loadTileModels(), RENDER_PARAMS.props.flags.enabled && loadCityFlagModel(), loadRoadBollardModel()]);
const visualRoot = createRoot(document.getElementById('root')!);
renderFixture();
