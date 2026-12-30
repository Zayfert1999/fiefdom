/** Размещает флаги на крышах. Игра и песочница используют общие геометрии и один ветер на сцену. */
import { logger } from '@/utils/logger';
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import type { TowerSpec } from '@/geometry/city/walls/wallLayout';
import { createClothMaterial, useSurfaceMaterial } from '@/renderer3d/materials/surfaceMaterials';
import { getCityFlagModel, loadCityFlagModel } from '@/renderer3d/models/propModelRegistry';
import type { FlagParams } from '@/renderer3d/config/renderParams';
import type { WallGrowth } from './CityWallMeshObject';
import { attachFlagWind } from './flagWind';
import { reportFirstDraw } from '../../rendererStats';
import { useShadowCaster, useShadowInvalidation } from '../../lighting/shadowInvalidation';

const noRaycast = () => undefined;

function createSceneMaterials(bounds: THREE.Vector4, windy: boolean) {
  const fabric = createClothMaterial();
  if (!windy) return { fabric };
  return { fabric, wind: attachFlagWind(fabric, bounds) };
}

const FlagSceneContext = createContext<{
  model: NonNullable<ReturnType<typeof getCityFlagModel>>;
  materials: ReturnType<typeof createSceneMaterials>;
  scale: number;
  appearFrom: number;
  directionDegrees: number;
} | null>(null);

export function CityFlagScene({ params, children }: { params: FlagParams; children: ReactNode }) {
  const [model, setModel] = useState(getCityFlagModel);
  const { enabled, scale, appearFrom, wind } = params;
  const windy = wind.enabled;
  useEffect(() => {
    // В игре модель уже загружена. Песочница может впервые включить
    // выключенные в файле флаги и тогда запрашивает GLB по требованию.
    if (!enabled || model) return;
    let active = true;
    void loadCityFlagModel().then(loaded => {
      if (active) setModel(loaded);
    }).catch(error => {
      if (active) logger.error('renderer', 'city-flags-error', 'Не удалось загрузить модель флага', { error });
    });
    return () => { active = false; };
  }, [enabled, model]);
  const materials = useMemo(() => model && createSceneMaterials(model.clothBounds, windy), [model, windy]);
  useEffect(() => () => {
    materials?.fabric.dispose();
  }, [materials]);
  useLayoutEffect(() => { materials?.wind?.setParams(wind); }, [materials, wind]);
  useFrame(({ clock }) => {
    if (enabled && materials?.wind) materials.wind.time.value = clock.elapsedTime;
  });
  const context = useMemo(() => enabled && model && materials
    ? { model, materials, scale, appearFrom, directionDegrees: wind.directionDegrees }
    : null, [enabled, model, materials, scale, appearFrom, wind.directionDegrees]);
  return <FlagSceneContext.Provider value={context}>{children}</FlagSceneContext.Provider>;
}

interface CityFlagsProps {
  towers: readonly TowerSpec[];
  colors: readonly string[];
  baseY: number;
  growth: WallGrowth;
}

export function CityFlags(props: CityFlagsProps) {
  const scene = useContext(FlagSceneContext);
  return scene && props.towers.length > 0 && props.colors.length > 0
    ? <FlagInstances {...props} scene={scene} />
    : null;
}

function FlagInstances({ towers, colors, baseY, growth, scene }: CityFlagsProps & {
  scene: NonNullable<React.ContextType<typeof FlagSceneContext>>;
}) {
  const { model: { pole, cloth }, materials, scale, appearFrom, directionDegrees } = scene;
  const wood = useSurfaceMaterial('structure');
  const poles = useRef<THREE.InstancedMesh>(null);
  const cloths = useRef<THREE.InstancedMesh>(null);
  const lastGrowth = useRef(-1);
  const lastColors = useRef<{ mesh: THREE.InstancedMesh; colors: readonly string[] }>(null);
  const matrix = useMemo(() => new THREE.Matrix4(), []);
  const rotation = useMemo(() => new THREE.Matrix4().makeRotationY(THREE.MathUtils.degToRad(directionDegrees)), [directionDegrees]);
  const scaleVector = useMemo(() => new THREE.Vector3(), []);
  const invalidate = useShadowInvalidation();
  useShadowCaster(pole, towers, baseY, rotation, scale, appearFrom);

  const place = useMemo(() => () => {
    const p = poles.current;
    const c = cloths.current;
    const value = typeof growth === 'function' ? growth() : growth;
    if (!p || !c || lastGrowth.current === value) return;
    lastGrowth.current = value;
    // Масштаб растёт от порога появления, а основание следует за крышей.
    const size = THREE.MathUtils.smoothstep(value, appearFrom, 1) * TILE_SIZE * scale;
    const wasVisible = p.visible;
    p.visible = c.visible = size > 0;
    if (wasVisible || size > 0) invalidate?.(value >= 1 ? 'animation end' : 'animation', value >= 1);
    if (!size) return;
    matrix.copy(rotation).scale(scaleVector.setScalar(size));
    for (const [i, tower] of towers.entries()) {
      matrix.setPosition(tower.x, baseY + value * tower.height, tower.z);
      p.setMatrixAt(i, matrix);
      c.setMatrixAt(i, matrix);
    }
    p.instanceMatrix.needsUpdate = c.instanceMatrix.needsUpdate = true;
  }, [growth, appearFrom, scale, baseY, matrix, rotation, scaleVector, towers, invalidate]);

  useLayoutEffect(() => {
    const c = cloths.current;
    if (!c) return;
    const previous = lastColors.current;
    if (previous?.mesh === c && colors.length === previous.colors.length &&
      colors.every((color, i) => color === previous.colors[i])) return;
    const palette = colors.map(color => new THREE.Color(color));
    for (let i = 0; i < towers.length; i++) c.setColorAt(i, palette[i % palette.length]);
    if (c.instanceColor) c.instanceColor.needsUpdate = true;
    lastColors.current = { mesh: c, colors };
  }, [colors, towers.length]);
  useLayoutEffect(() => {
    lastGrowth.current = -1;
    place();
  }, [place]);
  useFrame(place);

  return <>
    <instancedMesh ref={poles} name="city-flag-poles" args={[pole, wood, towers.length]}
      raycast={noRaycast} frustumCulled={false} castShadow receiveShadow />
    <instancedMesh ref={cloths} name="city-flag-cloths" args={[cloth, materials.fabric, towers.length]}
      {...flagsDrawn} raycast={noRaycast} frustumCulled={false} castShadow={false} receiveShadow />
  </>;
}

const flagsDrawn = reportFirstDraw('city-flags-drawn', 'Отрисованы флаги города');
