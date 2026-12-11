// packages/client/src/renderer3d/camera/CameraRig.tsx
// ============================================
// 📷 КАМЕРА 3D-ДОСКИ (аналог useBoardCamera + useCamera)
// ============================================
// Ручное управление отдаёт MapControls (ЛКМ — панорама, ПКМ — вращение,
// колесо — зум, на тач-экране — один палец / два). Этот компонент добавляет
// то, что в SVG-версии делал useBoardCamera:
//   • стартовое центрирование на последнем тайле с учётом пропорций окна;
//   • плавное центрирование на превью-тайле и кадрирование завершённого региона;
//   • приближение к тайлу в фазе placeMeeple и возврат после неё;
//   • хоткеи: + / = / − (зум), 0 (сброс), стрелки (панорама);
//   • границы мира (WORLD_BOUNDS).
//
// Углы обзора (pitch/yaw), жёсткая или свободная камера — в cameraParams.json.
// Плавность — экспоненциальное сглаживание цели (target) и смещения камеры
// относительно цели (offset): так камера сохраняет угол обзора, который
// игрок выставил вращением. Любое ручное действие отменяет анимацию.
// ============================================
import { useCallback, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { TILE_SIZE, WORLD_BOUNDS } from '@fiefdom/shared/game/constants';
import { HOTKEY_DEFINITIONS } from '../../ui/hotkeys/hotkeys';
import type { CompletedRegion } from '@fiefdom/shared/game/scoring';
import { useHotkeys } from '@/ui/hotkeys/useHotkeys';
import { useGameStore } from '@/state/useGameStore';
import { parseFeatureKey } from '../board/boardMath';
import { CAMERA_PARAMS, DEFAULT_OFFSET, distanceToFrame } from './cameraParams';
import { BOARD_TOP_Y } from '../board/boardRenderSettings';
import { GEOMETRY_PARAMS } from '@/geometry/config/loadedGeometryParams';

// Углы, расстояния и скорость камеры задаёт пресет (cameraParams.json)
/** Смещение камеры от цели по умолчанию: старт и сброс по хоткею */
export const DEFAULT_CAMERA_OFFSET = new THREE.Vector3(DEFAULT_OFFSET.x, DEFAULT_OFFSET.y, DEFAULT_OFFSET.z);
/** Расстояние до цели при выборе мипла (аналог zoom ×2) */
const MEEPLE_DISTANCE = CAMERA_PARAMS.focus.meepleDistance;
/** Скорость сглаживания, 1/с */
const SMOOTHING = CAMERA_PARAMS.focus.smoothing;

export const CAMERA_MIN_DISTANCE = CAMERA_PARAMS.zoom.minDistance;
export const CAMERA_MAX_DISTANCE = CAMERA_PARAMS.zoom.maxDistance;

/** Минимальный интерфейс OrbitControls/MapControls, который нужен ригу */
interface ControlsLike {
  target: THREE.Vector3;
  addEventListener: (type: 'start', listener: () => void) => void;
  removeEventListener: (type: 'start', listener: () => void) => void;
}

interface Goal {
  x: number;
  z: number;
  offset: THREE.Vector3;
}

const WORLD_MIN_X = WORLD_BOUNDS.minX * TILE_SIZE - TILE_SIZE / 2;
const WORLD_MAX_X = WORLD_BOUNDS.maxX * TILE_SIZE + TILE_SIZE / 2;
const WORLD_MIN_Z = WORLD_BOUNDS.minY * TILE_SIZE - TILE_SIZE / 2;
const WORLD_MAX_Z = WORLD_BOUNDS.maxY * TILE_SIZE + TILE_SIZE / 2;

const scratch = new THREE.Vector3();

/** Габариты клеток региона, включая высоту городских башен или область монастыря. */
function getRegionBounds(region: CompletedRegion) {
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (const key of region.featureKeys) {
    const parts = parseFeatureKey(key);
    if (!parts) continue;
    minX = Math.min(minX, parts.x);
    minZ = Math.min(minZ, parts.y);
    maxX = Math.max(maxX, parts.x);
    maxZ = Math.max(maxZ, parts.y);
  }
  if (!Number.isFinite(minX)) return null;

  // Монастырь представлен одной фичей, но эффект завершения виден на всей области 3×3.
  const margin = region.type === 'monastery' ? 1.5 : 0.5;
  const { walls } = GEOMETRY_PARAMS;
  const extraHeight = region.type === 'city' && walls.enabled
    ? Math.max(walls.tower.height, walls.gate.towerHeight) : 0;
  return {
    x: (minX + maxX) * TILE_SIZE / 2,
    z: (minZ + maxZ) * TILE_SIZE / 2,
    halfWidth: (maxX - minX) * TILE_SIZE / 2 + margin * TILE_SIZE,
    halfDepth: (maxZ - minZ) * TILE_SIZE / 2 + margin * TILE_SIZE,
    height: BOARD_TOP_Y + extraHeight,
  };
}

export const CameraRig = () => {
  const controls = useThree((s) => s.controls) as unknown as ControlsLike | null;
  const camera = useThree((s) => s.camera);
  const aspect = useThree(s => s.size.height > 0 ? s.size.width / s.size.height : 1);

  const phase = useGameStore((s) => s.phase);
  const board = useGameStore((s) => s.board);
  const previewTile = useGameStore((s) => s.previewTile);
  const completionAnimations = useGameStore((s) => s.completionAnimations);

  const goal = useRef<Goal | null>(null);
  const savedOffset = useRef<THREE.Vector3 | null>(null);

  // ============================================
  // 🎯 ПРИМИТИВЫ
  // ============================================
  const currentOffset = useCallback(
    (): THREE.Vector3 => (controls ? camera.position.clone().sub(controls.target) : DEFAULT_CAMERA_OFFSET.clone()),
    [controls, camera]
  );

  /** Плавно перейти к цели (x, z — мировые координаты), при необходимости сменив смещение камеры */
  const moveTo = useCallback(
    (x: number, z: number, offset?: THREE.Vector3): void => {
      goal.current = { x, z, offset: offset ?? currentOffset() };
    },
    [currentOffset]
  );

  const lastTileCenter = useCallback((): { x: number; z: number } => {
    let last: { x: number; y: number } | undefined;
    for (const tile of board.values()) last = tile;
    return last ? { x: last.x * TILE_SIZE, z: last.y * TILE_SIZE } : { x: 0, z: 0 };
  }, [board]);

  /** Расстояние до цели в пределах допустимого, направление то же */
  const withDistance = useCallback(
    (distance: number): THREE.Vector3 => {
      const offset = currentOffset();
      return offset.setLength(Math.min(CAMERA_MAX_DISTANCE, Math.max(CAMERA_MIN_DISTANCE, distance)));
    },
    [currentOffset]
  );

  // ============================================
  // 🚀 СТАРТ: мгновенно встаём на последний тайл
  // ============================================
  const initialised = useRef(false);
  const startupOffset = useMemo(() => {
    const half = TILE_SIZE * (CAMERA_PARAMS.focus.startupRadiusTiles + 0.5);
    const distance = distanceToFrame(DEFAULT_OFFSET, aspect, { halfWidth: half, halfDepth: half, height: BOARD_TOP_Y });
    return DEFAULT_CAMERA_OFFSET.clone().setLength(Math.max(CAMERA_PARAMS.zoom.distance, distance));
  }, [aspect]);
  useEffect(() => {
    if (!controls || initialised.current) return;
    initialised.current = true;

    const { x, z } = lastTileCenter();
    controls.target.set(x, 0, z);
    camera.position.set(x + startupOffset.x, startupOffset.y, z + startupOffset.z);
  }, [controls, camera, lastTileCenter, startupOffset]);

  // Ручное управление отменяет анимацию
  useEffect(() => {
    if (!controls) return;
    const cancel = (): void => {
      goal.current = null;
    };
    controls.addEventListener('start', cancel);
    return () => controls.removeEventListener('start', cancel);
  }, [controls]);

  // ============================================
  // 🎬 АВТОМАТИЧЕСКИЕ ДВИЖЕНИЯ
  // ============================================
  // 1. Превью появилось или сменило клетку → центрируем на нём
  const prevPreview = useRef(previewTile);
  useEffect(() => {
    const prev = prevPreview.current;
    const curr = previewTile;
    const isNew = prev === null && curr !== null;
    const isMoved = prev !== null && curr !== null && (prev.x !== curr.x || prev.y !== curr.y);
    if ((isNew || isMoved) && curr) moveTo(curr.x * TILE_SIZE, curr.y * TILE_SIZE);
    prevPreview.current = curr;
  }, [previewTile, moveTo]);

  // 2–3. Вход в placeMeeple — приближаемся к тайлу, выход — возвращаем обзор
  const prevPhase = useRef(phase);
  useEffect(() => {
    const before = prevPhase.current;
    if (before !== phase) {
      const { x, z } = lastTileCenter();
      if (phase === 'placeMeeple' && board.size > 0) {
        savedOffset.current = currentOffset();
        moveTo(x, z, withDistance(MEEPLE_DISTANCE));
      } else if (before === 'placeMeeple') {
        moveTo(x, z, savedOffset.current ?? undefined);
        savedOffset.current = null;
      }
    }
    prevPhase.current = phase;
  }, [phase, board, lastTileCenter, currentOffset, moveTo, withDistance]);

  // 4. При завершении отодвигаем камеру только если регион не помещается при текущем зуме.
  const prevCompletions = useRef(0);
  useEffect(() => {
    const before = prevCompletions.current;
    const now = completionAnimations.length;
    if (before === 0 && now > 0) {
      const bounds = getRegionBounds(completionAnimations[now - 1].region);
      if (bounds) {
        const offset = currentOffset();
        const fitted = distanceToFrame(offset, aspect, bounds);
        moveTo(bounds.x, bounds.z, offset.setLength(Math.max(offset.length(), fitted)));
      }
    }
    prevCompletions.current = now;
  }, [completionAnimations, moveTo, currentOffset, aspect]);

  // ============================================
  // ⌨️ ХОТКЕИ
  // ============================================
  const enabled = phase !== 'endTurn';

  const zoomBy = useCallback(
    (factor: number): void => {
      if (!controls) return;
      const offset = currentOffset();
      goal.current = {
        x: controls.target.x,
        z: controls.target.z,
        offset: withDistance(offset.length() * factor),
      };
    },
    [controls, currentOffset, withDistance]
  );

  /** Сдвиг по экрану: forward — «вверх», right — «вправо» (в юнитах мира) */
  const panBy = useCallback(
    (forward: number, right: number): void => {
      if (!controls) return;
      const offset = currentOffset();
      // Направление взгляда на землю: от камеры к цели
      const fx = -offset.x;
      const fz = -offset.z;
      const length = Math.hypot(fx, fz) || 1;
      const dirX = fx / length;
      const dirZ = fz / length;
      moveTo(
        controls.target.x + dirX * forward + -dirZ * right,
        controls.target.z + dirZ * forward + dirX * right,
        offset
      );
    },
    [controls, currentOffset, moveTo]
  );

  const reset = useCallback((): void => {
    const { x, z } = lastTileCenter();
    moveTo(x, z, startupOffset.clone());
  }, [lastTileCenter, moveTo, startupOffset]);

  const pan = TILE_SIZE * CAMERA_PARAMS.controls.keyboardPanTiles;
  useHotkeys([
    { ...HOTKEY_DEFINITIONS.ZOOM_IN, action: () => zoomBy(1 / CAMERA_PARAMS.controls.keyboardZoomFactor), enabled },
    { ...HOTKEY_DEFINITIONS.ZOOM_IN_ALT, action: () => zoomBy(1 / CAMERA_PARAMS.controls.keyboardZoomFactor), enabled },
    { ...HOTKEY_DEFINITIONS.ZOOM_OUT, action: () => zoomBy(CAMERA_PARAMS.controls.keyboardZoomFactor), enabled },
    { ...HOTKEY_DEFINITIONS.RESET_CAMERA, action: reset, enabled },
    { ...HOTKEY_DEFINITIONS.PAN_UP, action: () => panBy(pan, 0), enabled },
    { ...HOTKEY_DEFINITIONS.PAN_DOWN, action: () => panBy(-pan, 0), enabled },
    { ...HOTKEY_DEFINITIONS.PAN_LEFT, action: () => panBy(0, -pan), enabled },
    { ...HOTKEY_DEFINITIONS.PAN_RIGHT, action: () => panBy(0, pan), enabled },
  ]);

  // ============================================
  // 🎞 КАДР
  // ============================================
  useFrame((_, delta) => {
    if (!controls) return;
    const target = controls.target;

    const g = goal.current;
    if (g) {
      const k = 1 - Math.exp(-SMOOTHING * delta);

      // Смещение камеры считаем ДО сдвига цели
      scratch.copy(camera.position).sub(target).lerp(g.offset, k);
      target.x += (g.x - target.x) * k;
      target.z += (g.z - target.z) * k;
      camera.position.copy(target).add(scratch);

      const remaining = Math.hypot(g.x - target.x, g.z - target.z);
      const offsetGap = scratch.distanceTo(g.offset);
      if (remaining < 0.5 && offsetGap < 0.5) goal.current = null;
    }

    // Границы мира: двигаем цель и камеру вместе, угол обзора не меняется
    const clampedX = Math.min(WORLD_MAX_X, Math.max(WORLD_MIN_X, target.x));
    const clampedZ = Math.min(WORLD_MAX_Z, Math.max(WORLD_MIN_Z, target.z));
    if (clampedX !== target.x || clampedZ !== target.z) {
      camera.position.x += clampedX - target.x;
      camera.position.z += clampedZ - target.z;
      target.x = clampedX;
      target.z = clampedZ;
    }
  });

  return null;
};
