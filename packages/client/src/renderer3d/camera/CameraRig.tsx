/** Координирует MapControls, профили и время жизни обработчиков игровой 3D-доски. */
import { useLayoutEffect, useRef, type RefObject } from 'react';
import { PerspectiveCamera, MOUSE, TOUCH } from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';
import { useFrame, useThree } from '@react-three/fiber';
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import { FINAL_SCORING_TIMING } from '@fiefdom/shared/game/animationTiming';
import { getPlacedUnits } from '@fiefdom/shared/game/placedUnits';
import type { PlacedTile } from '@fiefdom/shared/game/types';
import { useGameStore, type GameStore } from '@/state/useGameStore';
import { canInspectTile } from '@/state/slices/uiSlice';
import { activeUnitDraft } from '@/state/unitActionSelectors';
import { HOTKEY_DEFINITIONS as keys } from '@/ui/hotkeys/hotkeys';
import { useHotkeys } from '@/ui/hotkeys/useHotkeys';
import { BOARD_DRAG_THRESHOLD_PX } from '../board/boardMath';
import { registerBoardTap } from '../board/boardTap';
import { BOARD_TOP_Y } from '../board/boardRenderSettings';
import { unitFrame } from '../props/meeple/meepleGeometry';
import { availableUnitSpots, draftPlacementSpots } from '../props/meeple/spotUtils';
import { CAMERA_PARAMS, type CameraView } from './cameraParams';
import {
  acceptsMotion, clampZoom, controlsLimits, equivalentDistance, interruptMotion, offsetFromAngles,
  profileDistance, radians, samePose, stepMotion, type CameraMotion, type CameraPose, type MotionKind,
} from './cameraMotion';
import {
  boundsCenter, clampTarget, distanceToFrame, isInFrame, unionBounds,
  type BoardBounds,
} from './cameraFraming';

import { boardBounds, completionBounds, ground, panningBounds, tileBounds, tileHeight, world } from './cameraBounds';
import { useCameraSafeArea } from './useCameraSafeArea';

export interface CameraCommands {
  toggleView: () => void;
  overview: () => void;
  dispose: () => void;
}

interface RigCommands extends CameraCommands {
  reset: () => void;
  move: (forward: number, right: number, zoom: number) => void;
}

const { zoom, animation, focus, views } = CAMERA_PARAMS;
const mouseButtons = { LEFT: MOUSE.PAN, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN };
const touches = { ONE: TOUCH.PAN, TWO: TOUCH.DOLLY_PAN };
export function CameraRig({ commands, onViewChange, available }: {
  commands: RefObject<CameraCommands | null>;
  onViewChange: (view: CameraView) => void;
  available: RefObject<Set<string>>;
}) {
  const sceneCamera = useThree(s => s.camera);
  const canvas = useThree(s => s.gl.domElement);
  const safe = useCameraSafeArea(canvas);
  const set = useThree(s => s.set);
  const get = useThree(s => s.get);
  const invalidate = useThree(s => s.invalidate);
  const rig = useRef<RigCommands | null>(null);
  const tick = useRef<((delta: number) => void) | null>(null);

  useLayoutEffect(() => {
    if (!(sceneCamera instanceof PerspectiveCamera)) return;
    const camera = sceneCamera;
    // В MapControls из Three.js zoomToCursor используется и для центра
    // жеста pinch. Версия из обёртки Drei применяет его только к мыши.
    const controls = new MapControls(camera, canvas);
    Object.assign(controls, controlsLimits(views.perspective), {
      enableRotate: false,
      enableDamping: true,
      dampingFactor: CAMERA_PARAMS.controls.dampingFactor,
      screenSpacePanning: false,
      zoomToCursor: true,
      mouseButtons,
      touches,
    });
    const previousControls = get().controls;
    set({ controls });
    const onChange = () => invalidate();
    controls.addEventListener('change', onChange);
    const target = controls.target;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let view: CameraView = 'perspective';
    let motion: CameraMotion | null = null;
    let savedZoom: number | null = null;
    let dragging = false;
    let initialized = false;
    let mapBounds = ground;
    let panBounds = world;
    let last: PlacedTile | undefined;
    const seenCompletions = new Set<string>();

    function updateBoard(board: ReadonlyMap<string, PlacedTile>) {
      const next = boardBounds(board);
      mapBounds = next.bounds;
      last = next.last;
      updatePanBounds();
    }

    function updatePanBounds() {
      panBounds = panningBounds(mapBounds, available.current);
    }

    function readPose() {
      const dx = camera.position.x - target.x;
      const dy = camera.position.y - target.y;
      const dz = camera.position.z - target.z;
      const degrees = 180 / Math.PI;
      return {
        x: target.x, z: target.z, distance: equivalentDistance(Math.hypot(dx, dy, dz), camera.fov),
        pitchDeg: Math.atan2(dy, Math.hypot(dx, dz)) * degrees,
        yawDeg: Math.atan2(dx, dz) * degrees,
        fov: camera.fov,
      };
    }

    function applyPose(pose: CameraPose) {
      // После шага MapControls задаём новые ограничения и согласуем
      // target, матрицу камеры и FOV до отрисовки ближайшего кадра.
      Object.assign(controls, controlsLimits(pose));
      if (camera.fov !== pose.fov) {
        camera.fov = pose.fov;
        camera.updateProjectionMatrix();
      }
      const offset = offsetFromAngles(pose.pitchDeg, pose.yawDeg, profileDistance(pose.distance, pose.fov));
      target.set(pose.x, 0, pose.z);
      camera.position.set(pose.x + offset.x, offset.y, pose.z + offset.z);
      camera.lookAt(target);
      camera.updateMatrixWorld();
    }

    function clearDamping(current: CameraPose) {
      // update с выключенным damping расходует хвост инерции за один вызов.
      // Его смещение отбрасываем, чтобы новый перелёт начинался с видимой позы.
      controls.enableDamping = false;
      controls.update();
      applyPose(current);
    }

    function request(kind: MotionKind, from: CameraPose, to: CameraPose, duration: number, live = false) {
      if (motion?.kind === kind && samePose(motion.to, to)) return;
      if (samePose(from, to)) {
        motion = null;
        controls.enableDamping = true;
        return;
      }
      if (!live) clearDamping(from);
      if (reducedMotion.matches || (kind === 'inspect' && document.documentElement.hasAttribute('data-reduce-ui'))) {
        motion = null;
        applyPose(to);
        controls.enableDamping = true;
      } else {
        motion = { kind, from, to, elapsed: 0, duration, live };
      }
      invalidate();
    }

    function frameCamera(profile = views[view]) {
      return { ...profile, aspect: camera.aspect, safe: safe.current };
    }

    function lastBounds(radius: number, height?: number) {
      return last
        ? tileBounds(last.x, last.y, radius, height ?? tileHeight(last.templateId, last.geometrySeed))
        : tileBounds(0, 0, radius, height);
    }

    function initialize() {
      const bounds = lastBounds(focus.startupRadiusTiles + 0.5);
      const fit = distanceToFrame(frameCamera(), bounds, boundsCenter(bounds), panBounds, zoom.distance, true);
      applyPose({ ...views[view], ...fit });
      initialized = true;
      invalidate();
    }

    function autofocus(kind: 'preview' | 'completion', bounds: BoardBounds) {
      if (!acceptsMotion(motion, kind, dragging)) {
        // При подтверждении мипла восстановление масштаба и подсчёт могут
        // начаться синхронно. Вписываем регионы в ту же цель, не ставя их в очередь.
        if (kind === 'completion' && motion?.kind === 'restore' && !dragging) {
          const goal = motion.to;
          const frame = frameCamera(goal);
          if (!isInFrame(frame, bounds, goal, goal.distance)) {
            const fit = distanceToFrame(frame, unionBounds(lastBounds(0.5), bounds), goal, panBounds, goal.distance);
            request('restore', readPose(), { ...goal, ...fit }, animation.restoreMs);
          }
        }
        return;
      }
      const current = readPose();
      const frame = frameCamera(current);
      if (isInFrame(frame, bounds, current, current.distance)) {
        if (motion?.kind === kind) {
          motion = null;
          controls.enableDamping = true;
        }
        return;
      }
      const fit = distanceToFrame(frame, bounds, current, panBounds, clampZoom(current.distance));
      request(kind, current, { ...current, ...fit }, kind === 'preview' ? animation.previewMs : animation.completionMs);
    }

    function beginMeeple() {
      const switching = motion?.kind === 'view' && !motion.live ? motion : null;
      if (!last || dragging || (!switching && !acceptsMotion(motion, 'meeple', false))) return;
      const current = readPose();
      const originalZoom = clampZoom(current.distance);
      const state = useGameStore.getState();
      const player = state.players[state.currentTurn];
      const draft = activeUnitDraft(state);
      const unitType = player && Object.keys(player.inventory)[0];
      const spots = player && draft ? draftPlacementSpots(last, state.regionManager, player, draft)
        : player && unitType ? availableUnitSpots(last, state.regionManager, player, unitType) : [];
      let bounds = lastBounds(spots.length ? Math.max(focus.meepleRadiusTiles, 0.5) : 0.5);
      // Добавляем габариты доступных фигур. Верхнюю границу рельефа берём
      // из настроек доски, чтобы кадр не зависел от перестроения меша поля.
      for (const { world: { x, z }, surfaceY, unitType: type } of spots) {
        const { height, hitRadius } = unitFrame(type);
        bounds = unionBounds(bounds, {
          minX: x - hitRadius, maxX: x + hitRadius,
          minZ: z - hitRadius, maxZ: z + hitRadius,
          height: Math.max(BOARD_TOP_Y, surfaceY) + height,
        });
      }
      const destination = switching?.to ?? current;
      const frame = frameCamera(destination);
      const fit = distanceToFrame(frame, bounds, destination, panBounds, spots.length ? zoom.minDistance : originalZoom);
      if (fit.distance >= originalZoom - 0.05 && isInFrame(frame, bounds, destination, originalZoom)) {
        if (motion?.kind === 'preview') {
          motion = null;
          controls.enableDamping = true;
        }
        return;
      }
      if (fit.distance < originalZoom - 0.05) savedZoom = originalZoom;
      if (switching) {
        request('view', current, { ...destination, ...fit }, switching.duration - switching.elapsed);
      } else {
        request('meeple', current, { ...current, ...fit }, animation.meepleMs);
      }
    }

    function restoreMeeple() {
      const distance = savedZoom;
      savedZoom = null;
      if (dragging) return;
      const current = readPose();
      if (distance === null || Math.abs(current.distance - distance) < 0.05) {
        if (motion?.kind === 'meeple') {
          motion = null;
          controls.enableDamping = true;
        } else if (distance !== null && motion?.kind === 'view' && !motion.live) {
          request('view', current, { ...current, ...views[view] }, motion.duration - motion.elapsed);
        }
        return;
      }
      const bounds = lastBounds(0.5);
      if (motion?.kind === 'view' && !motion.live) {
        // Если вид ещё меняется, пересчитываем кадр по выбранному профилю
        // и завершаем тот же переход в исходный срок.
        const fit = distanceToFrame(frameCamera(), bounds, current, panBounds, distance);
        request('view', current, { ...views[view], ...fit }, motion.duration - motion.elapsed);
      } else if (acceptsMotion(motion, 'restore', dragging)) {
        const fit = distanceToFrame(frameCamera(current), bounds, current, panBounds, distance);
        request('restore', current, { ...current, ...fit }, animation.restoreMs);
      }
    }

    function frameRecallTarget(state: GameStore, previous: GameStore) {
      const draft = activeUnitDraft(state);
      if (!draft?.unitType || draft.selected || state.phase !== previous.phase ||
          draft.unitType === previous.unitActionDraft?.unitType || !acceptsMotion(motion, 'meeple', dragging)) return;
      const pose = readPose();
      const frame = frameCamera(pose);
      let nearest: BoardBounds | undefined;
      let distance = Infinity;
      for (const action of draft.actions) {
        if (action.type !== 'recallUnit') continue;
        const tile = state.board.get(action.tileKey);
        if (!tile || !getPlacedUnits(tile).some(unit => unit.id === action.unitId && unit.unitType === draft.unitType)) continue;
        const bounds = tileBounds(tile.x, tile.y, 0.5,
          Math.max(BOARD_TOP_Y + unitFrame(draft.unitType).height, tileHeight(tile.templateId, tile.geometrySeed)));
        if (isInFrame(frame, bounds, pose, pose.distance)) return;
        const center = boundsCenter(bounds);
        const gap = Math.hypot(center.x - pose.x, center.z - pose.z);
        if (gap < distance) {
          distance = gap;
          nearest = bounds;
        }
      }
      if (!nearest) return;
      const fit = distanceToFrame(frame, nearest, pose, panBounds, pose.distance);
      request('meeple', pose, { ...pose, ...fit }, animation.meepleMs);
    }

    function explicitFrame(kind: 'reset' | 'overview', duration = kind === 'reset' ? animation.resetMs : animation.overviewMs) {
      if (dragging) return;
      savedZoom = null;
      updatePanBounds();
      const bounds = kind === 'reset' ? lastBounds(0.5) : mapBounds;
      const fit = distanceToFrame(frameCamera(), bounds, boundsCenter(bounds), panBounds,
        kind === 'reset' ? zoom.distance : zoom.minDistance, true);
      request(kind, readPose(), { ...views[view], ...fit }, duration);
    }

    function inspectTile(tile: PlacedTile) {
      if (dragging) return;
      updatePanBounds();
      const current = readPose();
      const destination = motion?.kind === 'view' ? motion.to : current;
      const bounds = tileBounds(tile.x, tile.y, 0.5, tileHeight(tile.templateId, tile.geometrySeed));
      const fit = distanceToFrame(frameCamera(destination), bounds, boundsCenter(bounds), panBounds,
        clampZoom(current.distance), true);
      request('inspect', current, { ...destination, ...fit }, animation.resetMs);
    }

    const cancelManual = () => {
      savedZoom = null;
      motion = interruptMotion(motion, readPose(), views[view]);
      controls.enableDamping = true;
      invalidate();
    };

    const rigCommands: RigCommands = {
      toggleView() {
        view = view === 'perspective' ? 'topDown' : 'perspective';
        onViewChange(view);
        const current = readPose();
        request('view', current, { ...current, ...views[view] }, animation.viewSwitchMs, dragging);
      },
      reset: () => explicitFrame('reset'),
      overview: () => explicitFrame('overview'),
      dispose,
      move(forward, right, factor) {
        if (dragging) return;
        savedZoom = null;
        updatePanBounds();
        const current = readPose();
        const base = motion?.kind === 'keyboard' ? motion.to : current;
        const yaw = radians(base.yawDeg);
        const point = clampTarget({
          x: base.x - Math.sin(yaw) * forward + Math.cos(yaw) * right,
          z: base.z - Math.cos(yaw) * forward - Math.sin(yaw) * right,
        }, panBounds);
        request('keyboard', current, { ...views[view], ...point, distance: clampZoom(base.distance * factor) }, 0);
      },
    };
    rig.current = rigCommands;
    commands.current = rigCommands;

    tick.current = delta => {
      controls.update();
      if (!initialized) return;
      // Перенос в паре сохраняет относительную позу. В штатном зуме
      // MapControls пересекает плоскость цели и этот перенос равен нулю.
      if (target.y !== 0) {
        camera.position.y -= target.y;
        target.y = 0;
        camera.updateMatrixWorld();
      }
      if (motion && (!dragging || motion.live)) {
        const next = stepMotion(motion, readPose(), delta);
        motion = next.motion;
        applyPose(next.pose);
        if (!motion) controls.enableDamping = true;
        else invalidate();
      }
      // MapControls панорамирует вдоль земли. При упоре сдвигаем камеру вместе
      // с целью, иначе менялись бы углы и положение под курсором.
      const bounded = clampTarget(target, panBounds);
      if (bounded.x !== target.x || bounded.z !== target.z) {
        camera.position.x += bounded.x - target.x;
        camera.position.z += bounded.z - target.z;
        target.set(bounded.x, 0, bounded.z);
        camera.updateMatrixWorld();
      }
    };

    // MapControls сообщает start при нажатии, даже если игрок только выбирает
    // клетку или мипла. Автовосстановление отменяем после реального жеста.
    const pointers = new Map<number, { x: number; y: number }>();
    let gestureMoved = false;
    let manualStarted = false;
    const pointerDown = (event: PointerEvent) => {
      if (!pointers.size) {
        gestureMoved = false;
        manualStarted = false;
      }
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (event.pointerType === 'touch' && pointers.size > 1) {
        gestureMoved = true;
        manualStarted = true;
        cancelManual();
      }
    };
    const pointerMove = (event: PointerEvent) => {
      const start = pointers.get(event.pointerId);
      if (!dragging || !start) return;
      const distance = Math.hypot(event.clientX - start.x, event.clientY - start.y);
      // MapControls применяет даже субпороговое смещение. Порог клика
      // нужен только для защиты от случайной установки тайла.
      if (distance > BOARD_DRAG_THRESHOLD_PX) gestureMoved = true;
      if (distance > 0 && !manualStarted) {
        manualStarted = true;
        cancelManual();
      }
    };
    const pointerEnd = (event: PointerEvent) => {
      const start = pointers.get(event.pointerId);
      if (event.type === 'pointerup' && event.pointerType === 'touch' && start &&
          pointers.size === 1 && !gestureMoved &&
          Math.hypot(event.clientX - start.x, event.clientY - start.y) <= BOARD_DRAG_THRESHOLD_PX) {
        registerBoardTap(event);
      }
      if (pointers.delete(event.pointerId) && !pointers.size) {
        dragging = false;
        invalidate();
      }
    };
    const suppressDragClick = (event: MouseEvent) => {
      if (gestureMoved) event.stopPropagation();
    };
    const startManual = () => {
      dragging = true;
      // Колесо начинает и заканчивает действие синхронно, без pointerdown.
      if (!pointers.size) cancelManual();
    };
    const endManual = () => { dragging = pointers.size > 0; };
    controls.addEventListener('start', startManual);
    controls.addEventListener('end', endManual);
    canvas.addEventListener('pointerdown', pointerDown, true);
    canvas.addEventListener('click', suppressDragClick, true);
    window.addEventListener('pointermove', pointerMove, true);
    window.addEventListener('pointerup', pointerEnd, true);
    window.addEventListener('pointercancel', pointerEnd, true);
    const resetInput = () => {
      // Пропущенный pointerup оставляет MapControls в режиме жеста.
      // Передаём штатную отмену каждому ещё активному указателю.
      for (const pointerId of pointers.keys()) {
        canvas.dispatchEvent(new PointerEvent('pointercancel', { pointerId, bubbles: true }));
      }
      pointers.clear();
      dragging = false;
      invalidate();
    };
    window.addEventListener('blur', resetInput);

    updateBoard(useGameStore.getState().board);
    initialize();
    if (useGameStore.getState().phase === 'unitAction') beginMeeple();
    const unsubscribe = useGameStore.subscribe((state, previous) => {
      if (state.gameStartTime !== previous.gameStartTime || state.roomId !== previous.roomId) {
        clearDamping(readPose());
        view = 'perspective';
        onViewChange(view);
        motion = null;
        savedZoom = null;
        seenCompletions.clear();
        initialized = false;
        controls.enableDamping = true;
      }
      if (state.board !== previous.board) {
        updateBoard(state.board);
        if (!initialized && state.board.size) initialize();
      }
      if (!initialized) return;

      const inspection = state.tileInspection;
      if (inspection && inspection !== previous.tileInspection && canInspectTile(state, inspection)) {
        const tile = state.board.get(inspection.tileKey);
        if (tile) inspectTile(tile);
      }

      if (state.phase !== previous.phase) {
        if (state.phase === 'unitAction') beginMeeple();
        else if (previous.phase === 'unitAction') restoreMeeple();
      }
      if (state.unitActionDraft !== previous.unitActionDraft) frameRecallTarget(state, previous);
      const preview = state.previewTile;
      if (preview && (preview.x !== previous.previewTile?.x || preview.y !== previous.previewTile.y)) {
        updatePanBounds();
        autofocus('preview', tileBounds(preview.x, preview.y, 0.5, tileHeight(preview.tile.id, preview.tile.geometrySeed)));
      } else if (!preview && motion?.kind === 'preview') {
        motion = null;
        controls.enableDamping = true;
      }

      if (state.scoreAnimationBatch !== previous.scoreAnimationBatch && state.scoreAnimationBatch) {
        if (state.scoreAnimationBatchIsFinal) {
          // Один общий кадр на всю группу, до появления первых очков.
          const revealMs = FINAL_SCORING_TIMING.regionMs * FINAL_SCORING_TIMING.scoreRevealFraction;
          if (acceptsMotion(motion, 'overview', dragging)) {
            explicitFrame('overview', Math.min(animation.overviewMs, revealMs));
          }
          return;
        }
        let bounds: BoardBounds | null = null;
        for (const region of state.scoreAnimationBatch) {
          const id = JSON.stringify([region.type, region.rootKey, [...region.featureKeys].sort(), region.points]);
          if (seenCompletions.has(id)) continue;
          seenCompletions.add(id);
          const volume = completionBounds(region, state.board);
          if (volume) bounds = unionBounds(bounds, volume);
        }
        if (bounds) autofocus('completion', bounds);
      }
    });

    function dispose() {
      if (rig.current !== rigCommands) return;
      unsubscribe();
      controls.removeEventListener('start', startManual);
      controls.removeEventListener('end', endManual);
      controls.removeEventListener('change', onChange);
      controls.dispose();
      if (get().controls === controls) set({ controls: previousControls });
      canvas.removeEventListener('pointerdown', pointerDown, true);
      canvas.removeEventListener('click', suppressDragClick, true);
      window.removeEventListener('pointermove', pointerMove, true);
      window.removeEventListener('pointerup', pointerEnd, true);
      window.removeEventListener('pointercancel', pointerEnd, true);
      window.removeEventListener('blur', resetInput);
      tick.current = null;
      rig.current = null;
      commands.current = null;
    }

    return dispose;
  }, [available, canvas, commands, get, invalidate, onViewChange, safe, sceneCamera, set]);

  const pan = TILE_SIZE * CAMERA_PARAMS.controls.keyboardPanTiles;
  const factor = CAMERA_PARAMS.controls.keyboardZoomFactor;
  useHotkeys([
    { ...keys.TOGGLE_CAMERA_VIEW, action: () => rig.current?.toggleView() },
    { ...keys.OVERVIEW_CAMERA, action: () => rig.current?.overview() },
    { ...keys.RESET_CAMERA, action: () => rig.current?.reset() },
    { ...keys.ZOOM_IN, action: () => rig.current?.move(0, 0, 1 / factor) },
    { ...keys.ZOOM_IN_ALT, action: () => rig.current?.move(0, 0, 1 / factor) },
    { ...keys.ZOOM_OUT, action: () => rig.current?.move(0, 0, factor) },
    { ...keys.PAN_UP, action: () => rig.current?.move(pan, 0, 1) },
    { ...keys.PAN_DOWN, action: () => rig.current?.move(-pan, 0, 1) },
    { ...keys.PAN_LEFT, action: () => rig.current?.move(0, -pan, 1) },
    { ...keys.PAN_RIGHT, action: () => rig.current?.move(0, pan, 1) },
  ]);

  useFrame((_, delta) => tick.current?.(delta), -1);
  return null;
}
