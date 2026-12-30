/** Общее освещение доски и миниатюр. Для доски также подгоняет тени под область камеры. */
import { useContext, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { TILE_SIZE, WORLD_BOUNDS } from '@fiefdom/shared/game/constants';
import { PAINTERLY_PALETTE } from '@/theme/renderPalette';
import { RENDER_PARAMS } from '../config/renderParams';
import { ShadowInvalidationContext } from './shadowInvalidation';
import { coversShadowView } from './shadowCoverage';

const UP = new THREE.Vector3(0, 1, 0);
const { hemisphere } = RENDER_PARAMS.lighting;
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
  cacheShadows?: boolean;
  sunParams?: typeof RENDER_PARAMS.lighting.sun;
  hemisphereIntensity?: number;
  shadowParams?: typeof RENDER_PARAMS.shadows;
  bounds?: { width: number; depth: number };
}

export const BoardLights = ({
  shadowSize, shadows, shadowHz, bounds, cacheShadows = true, sunParams = RENDER_PARAMS.lighting.sun,
  hemisphereIntensity = hemisphere.intensity, shadowParams = RENDER_PARAMS.shadows,
}: BoardLightsProps) => {
  const minBoardX = bounds ? -bounds.width / 2 : WORLD_MIN_X;
  const maxBoardX = bounds ? bounds.width / 2 : WORLD_MAX_X;
  const minBoardZ = bounds ? -bounds.depth / 2 : WORLD_MIN_Z;
  const maxBoardZ = bounds ? bounds.depth / 2 : WORLD_MAX_Z;
  const invalidation = useContext(ShadowInvalidationContext);
  const gl = useThree(state => state.gl);
  const invalidateFrame = useThree(state => state.invalidate);
  const { azimuthDeg, altitudeDeg } = sunParams;
  const { paddingTiles, safeMarginTiles, shrinkThreshold } = shadowParams.cache;
  const basis = useMemo(() => {
    const azimuth = THREE.MathUtils.degToRad(azimuthDeg);
    const altitude = THREE.MathUtils.degToRad(altitudeDeg);
    const towardSun = new THREE.Vector3(
      Math.cos(altitude) * Math.sin(azimuth), Math.sin(altitude), Math.cos(altitude) * Math.cos(azimuth),
    );
    const lightX = new THREE.Vector3().crossVectors(UP, towardSun).normalize();
    return { towardSun, lightX, lightY: new THREE.Vector3().crossVectors(towardSun, lightX) };
  }, [azimuthDeg, altitudeDeg]);
  const { towardSun, lightX, lightY } = basis;
  const initialPosition = useMemo(() => towardSun.clone().multiplyScalar(TILE_SIZE), [towardSun]);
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
    coverage: new THREE.Box3(),
    fittedWidth: 0,
    fittedHeight: 0,
    mapSize: 0,
    maxBoardX: 0,
    maxBoardZ: 0,
  }), []);
  useLayoutEffect(() => {
    fit.coverage.makeEmpty();
    fit.mapSize = 0;
  }, [fit, paddingTiles, safeMarginTiles, shrinkThreshold]);
  const depthOffset = shadowParams.depthOffset;
  useLayoutEffect(() => {
    const shadow = sun.current?.shadow;
    if (shadow) shadow.bias = -depthOffset / (shadow.camera.far - shadow.camera.near);
  }, [depthOffset]);

  useLayoutEffect(() => {
    if (!shadows || !sun.current || !invalidation) return;
    const light = sun.current;
    const { shadow } = light;
    shadow.mapSize.setScalar(shadowSize);
    shadow.autoUpdate = false;
    shadow.needsUpdate = false;
    fit.coverage.makeEmpty();
    fit.mapSize = 0;
    invalidation.invalidate('light');

    function observePasses(requests: NonNullable<typeof invalidation>) {
      const { shadowMap } = gl;
      const render = shadowMap.render;
      // Three и N8AO вызывают этот проход после всех обновлений useFrame.
      // N8AO отключает оба глобальных флага на проходе прозрачных объектов.
      shadowMap.render = (...args) => {
        const now = performance.now();
        const canRender = shadowMap.enabled && (shadowMap.autoUpdate || shadowMap.needsUpdate) &&
          args[0].includes(light) && !gl.getContext().isContextLost();
        const reason = canRender
          ? (!cacheShadows ? 'continuous' : requests.next(now, shadowHz ? 1000 / shadowHz : 0))
          : undefined;
        if (reason) shadow.needsUpdate = true;
        render.apply(shadowMap, args);
        if (reason && !shadow.needsUpdate && shadow.map) {
          requests.didRender(reason, now, shadow.map.width);
        } else if (shadowMap.enabled && requests.next(now, 0)) {
          invalidateFrame();
        }
      };
      return () => { shadowMap.render = render; };
    }
    let unobserve = observePasses(invalidation);
    const restore = () => {
      unobserve();
      unobserve = observePasses(invalidation);
      fit.coverage.makeEmpty();
      fit.mapSize = 0;
      invalidation.invalidate('context');
    };
    gl.domElement.addEventListener('webglcontextrestored', restore);
    return () => {
      gl.domElement.removeEventListener('webglcontextrestored', restore);
      unobserve();
      shadow.dispose();
      shadow.map = null;
      shadow.mapPass = null;
    };
  }, [shadows, shadowSize, cacheShadows, shadowHz, basis, fit, gl, invalidation, invalidateFrame]);

  useFrame(({ camera }) => {
    const light = sun.current;
    if (!shadows || !light || !(camera instanceof THREE.PerspectiveCamera)) return;
    const { shadow } = light;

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
        fit.viewInLight.expandByPoint(fit.projected.set(fit.corner.dot(lightX), fit.corner.dot(lightY)));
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
            fit.corner.dot(lightX), fit.corner.dot(lightY), fit.corner.dot(towardSun)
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
    const padding = cacheShadows ? paddingTiles * TILE_SIZE : 0;
    const safeMargin = padding > 0 ? safeMarginTiles * TILE_SIZE : 0;
    const requiredWidth = max.x - min.x;
    const requiredHeight = max.y - min.y;
    const width = roundUp(requiredWidth + 2 * padding + 0.25 * TILE_SIZE);
    const height = roundUp(requiredHeight + 2 * padding + 0.25 * TILE_SIZE);
    const shadowCamera = shadow.camera;
    const canShrink = width < 2 * shadowCamera.right || height < 2 * shadowCamera.top;
    if (cacheShadows && coversShadowView(fit.coverage, fit.lightSpace,
      fit.fittedWidth, fit.fittedHeight, safeMargin, canShrink ? shrinkThreshold : undefined)) return;

    fit.fittedWidth = requiredWidth;
    fit.fittedHeight = requiredHeight;
    const texelX = width / shadow.mapSize.x;
    const texelY = height / shadow.mapSize.y;
    const centerX = Math.round((min.x + max.x) / (2 * texelX)) * texelX;
    const centerY = Math.round((min.y + max.y) / (2 * texelY)) * texelY;
    const centerZ = Math.round((min.z + max.z) / TILE_SIZE) * TILE_SIZE / 2;
    const distance = roundUp((max.z - min.z) / 2) + 2 * TILE_SIZE;
    fit.coverage.min.set(centerX - width / 2, centerY - height / 2, centerZ - distance);
    fit.coverage.max.set(centerX + width / 2, centerY + height / 2, centerZ + distance - TILE_SIZE);
    fit.center.copy(lightX).multiplyScalar(centerX).addScaledVector(lightY, centerY)
      .addScaledVector(towardSun, centerZ);
    fit.origin.copy(fit.center).addScaledVector(towardSun, distance);
    const repositioned = !light.target.position.equals(fit.center) || !light.position.equals(fit.origin);
    if (repositioned) {
      light.position.copy(fit.origin);
      light.target.position.copy(fit.center);
      light.target.updateMatrixWorld();
    }

    const resized = shadowCamera.right !== width / 2 || shadowCamera.top !== height / 2 || shadowCamera.far !== 2 * distance;
    if (resized) {
      shadowCamera.left = -width / 2;
      shadowCamera.right = width / 2;
      shadowCamera.bottom = -height / 2;
      shadowCamera.top = height / 2;
      shadowCamera.near = TILE_SIZE;
      shadowCamera.far = 2 * distance;
      // Three ожидает нормализованное смещение глубины. При изменении камеры теней
      // сохраняем величину смещения в мировых единицах.
      shadow.bias = -depthOffset / (shadowCamera.far - shadowCamera.near);
      shadowCamera.updateProjectionMatrix();
    }
    if (repositioned || resized) invalidation?.invalidate('coverage');
  });

  return (
    <>
      <hemisphereLight args={[PAINTERLY_PALETTE.lighting.sky, PAINTERLY_PALETTE.lighting.ground, hemisphereIntensity]} />
      <directionalLight
        ref={sun}
        position={initialPosition}
        color={PAINTERLY_PALETTE.lighting.sun}
        intensity={sunParams.intensity}
        castShadow={shadows}
        shadow-normalBias={shadowParams.normalBias}
        shadow-intensity={shadowParams.intensity}
      />
    </>
  );
};
