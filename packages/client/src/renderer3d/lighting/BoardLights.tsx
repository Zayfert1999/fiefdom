/** Общее освещение доски и миниатюр. Для доски также подгоняет тени под область камеры. */
import { useContext, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { TILE_SIZE, WORLD_BOUNDS } from '@fiefdom/shared/game/constants';
import { useGameStore, type GameStore } from '@/state/useGameStore';
import { PAINTERLY_PALETTE } from '@/theme/renderPalette';
import { RENDER_PARAMS } from '../config/renderParams';
import { BoardRenderProfile } from '../board/boardRenderProfile';

const UP = new THREE.Vector3(0, 1, 0);
const { sun: sunParams, hemisphere } = RENDER_PARAMS.lighting;
const { shadows: shadowParams } = RENDER_PARAMS;
const azimuth = THREE.MathUtils.degToRad(sunParams.azimuthDeg);
const altitude = THREE.MathUtils.degToRad(sunParams.altitudeDeg);
const TOWARD_SUN = new THREE.Vector3(
  Math.cos(altitude) * Math.sin(azimuth), Math.sin(altitude), Math.cos(altitude) * Math.cos(azimuth),
);
const SUN_POSITION = TOWARD_SUN.clone().multiplyScalar(TILE_SIZE);
const LIGHT_X = new THREE.Vector3().crossVectors(UP, TOWARD_SUN).normalize();
const LIGHT_Y = new THREE.Vector3().crossVectors(TOWARD_SUN, LIGHT_X);
const CASTER_HEIGHT = TILE_SIZE;
const CASTER_MARGIN = 1.25 * TILE_SIZE;
const SHADOW_VIEW_PADDING = 0.4 * TILE_SIZE;
const WORLD_MIN_X = (WORLD_BOUNDS.minX - 0.5) * TILE_SIZE;
const WORLD_MAX_X = (WORLD_BOUNDS.maxX + 0.5) * TILE_SIZE;
const WORLD_MIN_Z = (WORLD_BOUNDS.minY - 0.5) * TILE_SIZE;
const WORLD_MAX_Z = (WORLD_BOUNDS.maxY + 0.5) * TILE_SIZE;
const SCREEN_CORNERS = [[-1, -1], [-1, 1], [1, -1], [1, 1]] as const;
const CASTER_LEVELS = [0, CASTER_HEIGHT] as const;
const roundUp = (size: number) => Math.ceil(size / TILE_SIZE) * TILE_SIZE;

interface BoardLightsProps {
  shadowSize: number;
  shadows: boolean;
  shadowHz?: number;
  bounds?: { width: number; depth: number };
}

export const BoardLights = ({ shadowSize, shadows, shadowHz, bounds }: BoardLightsProps) => {
  const minBoardX = bounds ? -bounds.width / 2 : WORLD_MIN_X;
  const maxBoardX = bounds ? bounds.width / 2 : WORLD_MAX_X;
  const minBoardZ = bounds ? -bounds.depth / 2 : WORLD_MIN_Z;
  const maxBoardZ = bounds ? bounds.depth / 2 : WORLD_MAX_Z;
  // Песочница меняет геометрию независимо от игрового состояния.
  const dynamicShadows = bounds !== undefined;
  const { flagWind } = useContext(BoardRenderProfile);
  const sun = useRef<THREE.DirectionalLight>(null);
  const fit = useMemo(() => ({
    ray: new THREE.Vector3(),
    corner: new THREE.Vector3(),
    ground: new THREE.Box3(),
    viewInLight: new THREE.Box2(),
    projected: new THREE.Vector2(),
    lightSpace: new THREE.Box3(),
    center: new THREE.Vector3(),
    origin: new THREE.Vector3(),
    cameraWorld: new THREE.Matrix4(),
    cameraProjection: new THREE.Matrix4(),
    mapSize: 0,
    maxBoardX: 0,
    maxBoardZ: 0,
  }), []);
  const casters = useRef({ previous: null as GameStore | null, hasMeeples: false, hasFlags: false, lastUpdateMs: -Infinity });

  // При отключении теней или смене разрешения освобождаем карту. Three создаст её снова при первом проходе.
  useLayoutEffect(() => {
    const shadow = sun.current?.shadow;
    if (!shadows || !shadow) return;
    shadow.mapSize.setScalar(shadowSize);
    shadow.autoUpdate = dynamicShadows;
    shadow.needsUpdate = true;
    return () => {
      shadow.dispose();
      shadow.map = null;
      shadow.mapPass = null;
    };
  }, [shadows, shadowSize, dynamicShadows]);

  useFrame(({ camera, clock, scene }) => {
    const light = sun.current;
    if (!shadows || !light || !(camera instanceof THREE.PerspectiveCamera)) return;
    const { shadow } = light;
    const nowMs = clock.elapsedTime * 1000;
    const tracked = casters.current;
    const elapsed = nowMs - tracked.lastUpdateMs;
    const frameDue = !shadowHz || elapsed < 0 || elapsed >= 1000 / shadowHz;
    let casterChange = false;
    if (!dynamicShadows) {
      const state = useGameStore.getState();
      const previous = tracked.previous;
      const boardChanged = state.board !== previous?.board;
      if (boardChanged) {
        tracked.hasMeeples = false;
        for (const tile of state.board.values()) {
          if (!tile.meeple) continue;
          tracked.hasMeeples = true;
          break;
        }
      }
      tracked.previous = state;
      const movingCasters = state.previewTile || state.placementAnimation
        || state.completionAnimations.length > 0 || state.phase === 'placeMeeple';
      casterChange = boardChanged || state.regionManager !== previous?.regionManager
        || state.previewTile !== previous?.previewTile || state.phase !== previous?.phase
        || state.placementAnimation !== previous?.placementAnimation
        || state.completionAnimations !== previous?.completionAnimations || state.queuedRegionKeys !== previous?.queuedRegionKeys;
      // Состав башен меняется при обновлении доски и владельцев. Между
      // ходами анимированным флагам достаточно той же частоты теней, что и миплам.
      if (boardChanged || state.regionManager !== previous?.regionManager || state.players !== previous?.players) {
        tracked.hasFlags = flagWind && RENDER_PARAMS.props.flags.wind.enabled && scene.getObjectByName('city-flag-cloths') !== undefined;
      }
      if (casterChange || (frameDue && (movingCasters ||
        ((tracked.hasMeeples || tracked.hasFlags) && elapsed >= shadowParams.idleFigureIntervalMs)))) {
        shadow.needsUpdate = true;
        tracked.lastUpdateMs = nowMs;
      }
    }
    // Изменение состава сцены и последний кадр анимации обновляют карту сразу.
    // Движение камеры и анимация внутри этапа делят один мобильный лимит.
    if (!dynamicShadows && !casterChange && !frameDue) return;

    // Пересекаем лучи экрана с доской и верхом объёма объектов, отбрасывающих тени.
    // У горизонта ограничиваем лучи дальней плоскостью камеры.
    camera.updateMatrixWorld();
    if (fit.mapSize === shadow.mapSize.x && fit.maxBoardX === maxBoardX && fit.maxBoardZ === maxBoardZ
      && fit.cameraWorld.equals(camera.matrixWorld)
      && fit.cameraProjection.equals(camera.projectionMatrix)) return;
    fit.cameraWorld.copy(camera.matrixWorld);
    fit.cameraProjection.copy(camera.projectionMatrix);
    fit.mapSize = shadow.mapSize.x;
    fit.maxBoardX = maxBoardX;
    fit.maxBoardZ = maxBoardZ;

    fit.ground.makeEmpty();
    fit.viewInLight.makeEmpty();
    for (const [x, y] of SCREEN_CORNERS) {
      fit.ray.set(x, y, 1).unproject(camera).sub(camera.position);
      for (const height of CASTER_LEVELS) {
        const t = fit.ray.y < 0 ? THREE.MathUtils.clamp((height - camera.position.y) / fit.ray.y, 0, 1) : 1;
        fit.corner.copy(camera.position).addScaledVector(fit.ray, t);
        fit.ground.expandByPoint(fit.corner);
        fit.viewInLight.expandByPoint(fit.projected.set(fit.corner.dot(LIGHT_X), fit.corner.dot(LIGHT_Y)));
      }
    }

    const minX = THREE.MathUtils.clamp(fit.ground.min.x - CASTER_MARGIN, minBoardX, maxBoardX);
    const maxX = THREE.MathUtils.clamp(fit.ground.max.x + CASTER_MARGIN, minBoardX, maxBoardX);
    const minZ = THREE.MathUtils.clamp(fit.ground.min.z - CASTER_MARGIN, minBoardZ, maxBoardZ);
    const maxZ = THREE.MathUtils.clamp(fit.ground.max.z + CASTER_MARGIN, minBoardZ, maxBoardZ);
    fit.lightSpace.makeEmpty();
    for (const x of [minX, maxX]) {
      for (const y of CASTER_LEVELS) {
        for (const z of [minZ, maxZ]) {
          fit.corner.set(x, y, z);
          fit.lightSpace.expandByPoint(fit.origin.set(
            fit.corner.dot(LIGHT_X), fit.corner.dot(LIGHT_Y), fit.corner.dot(TOWARD_SUN)
          ));
        }
      }
    }

    const { min, max } = fit.lightSpace;
    // Подгоняем текстуру теней под видимую область в координатах света: проекция
    // всего объёма тратит тексели на невидимые углы. Глубина охватывает и
    // объекты за экраном, чтобы они продолжали отбрасывать тени.
    for (const axis of ['x', 'y'] as const) {
      const visibleMin = Math.max(min[axis], fit.viewInLight.min[axis] - SHADOW_VIEW_PADDING);
      const visibleMax = Math.min(max[axis], fit.viewInLight.max[axis] + SHADOW_VIEW_PADDING);
      if (visibleMin < visibleMax) {
        min[axis] = visibleMin;
        max[axis] = visibleMax;
      }
    }
    const width = roundUp(max.x - min.x + 0.25 * TILE_SIZE);
    const height = roundUp(max.y - min.y + 0.25 * TILE_SIZE);
    const texelX = width / shadow.mapSize.x;
    const texelY = height / shadow.mapSize.y;
    const centerX = Math.round((min.x + max.x) / (2 * texelX)) * texelX;
    const centerY = Math.round((min.y + max.y) / (2 * texelY)) * texelY;
    const centerZ = Math.round((min.z + max.z) / TILE_SIZE) * TILE_SIZE / 2;
    const distance = roundUp((max.z - min.z) / 2) + 2 * TILE_SIZE;
    fit.center.copy(LIGHT_X).multiplyScalar(centerX).addScaledVector(LIGHT_Y, centerY)
      .addScaledVector(TOWARD_SUN, centerZ);
    fit.origin.copy(fit.center).addScaledVector(TOWARD_SUN, distance);
    if (!light.target.position.equals(fit.center) || !light.position.equals(fit.origin)) {
      light.position.copy(fit.origin);
      light.target.position.copy(fit.center);
      light.target.updateMatrixWorld();
      shadow.needsUpdate = true;
    }

    const shadowCamera = shadow.camera;
    if (shadowCamera.right !== width / 2 || shadowCamera.top !== height / 2 || shadowCamera.far !== 2 * distance) {
      shadowCamera.left = -width / 2;
      shadowCamera.right = width / 2;
      shadowCamera.bottom = -height / 2;
      shadowCamera.top = height / 2;
      shadowCamera.near = TILE_SIZE;
      shadowCamera.far = 2 * distance;
      // Three ожидает нормализованное смещение глубины. При изменении камеры теней
      // сохраняем величину смещения в мировых единицах.
      shadow.bias = -shadowParams.depthOffset / (shadowCamera.far - shadowCamera.near);
      shadowCamera.updateProjectionMatrix();
      shadow.needsUpdate = true;
    }
    if (shadow.needsUpdate) tracked.lastUpdateMs = nowMs;
  });

  return (
    <>
      <hemisphereLight args={[PAINTERLY_PALETTE.lighting.sky, PAINTERLY_PALETTE.lighting.ground, hemisphere.intensity]} />
      <directionalLight
        ref={sun}
        position={SUN_POSITION}
        color={PAINTERLY_PALETTE.lighting.sun}
        intensity={sunParams.intensity}
        castShadow={shadows}
        shadow-normalBias={shadowParams.normalBias}
        shadow-intensity={shadowParams.intensity}
      />
    </>
  );
};
