/** Ставит флаги на крыши и передаёт обоим проходам полотна общую анимацию ветра. */
import { useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import type { TowerSpec } from '@/geometry/city/walls/wallLayout';
import { useSurfaceMaterial } from '@/renderer3d/materials/surfaceMaterials';
import { getCityFlagModel } from '@/renderer3d/tiles/tileModelRegistry';
import type { createFlagWind } from './flagWind';

const noRaycast = () => undefined;

interface CityFlagsProps {
  wind: ReturnType<typeof createFlagWind>;
  towers: readonly TowerSpec[];
  colors: readonly string[];
  baseY: number;
  growth: () => number;
}

export function CityFlags({ towers, colors, baseY, growth, wind }: CityFlagsProps) {
  const { pole, cloth } = getCityFlagModel();
  const wood = useSurfaceMaterial('structure');
  const poles = useRef<THREE.InstancedMesh>(null);
  const cloths = useRef<THREE.InstancedMesh>(null);
  const lastGrowth = useRef(-1);
  const matrix = useMemo(() => new THREE.Matrix4(), []);

  const place = () => {
    const p = poles.current;
    const c = cloths.current;
    const value = growth();
    if (!p || !c || lastGrowth.current === value) return;
    lastGrowth.current = value;
    // Флаг раскрывается в последней трети строительства, а его основание
    // следует за текущей высотой крыши даже у более высоких воротных башен.
    const size = THREE.MathUtils.smoothstep(value, 2 / 3, 1) * TILE_SIZE;
    p.visible = c.visible = size > 0;
    if (!size) return;
    for (const [i, tower] of towers.entries()) {
      matrix.makeScale(size, size, size).setPosition(tower.x, baseY + value * tower.height, tower.z);
      p.setMatrixAt(i, matrix);
      c.setMatrixAt(i, matrix);
    }
    p.instanceMatrix.needsUpdate = c.instanceMatrix.needsUpdate = true;
  };

  useLayoutEffect(() => {
    const c = cloths.current;
    if (!c) return;
    const palette = colors.map(color => new THREE.Color(color));
    for (let i = 0; i < towers.length; i++) c.setColorAt(i, palette[i % palette.length]);
    if (c.instanceColor) c.instanceColor.needsUpdate = true;
    lastGrowth.current = -1;
    place();
  });
  useFrame(place);

  return <>
    <instancedMesh ref={poles} name="city-flag-poles" args={[pole, wood, towers.length]}
      raycast={noRaycast} frustumCulled={false} castShadow receiveShadow />
    <instancedMesh ref={cloths} name="city-flag-cloths" args={[cloth, wind.fabric, towers.length]} customDepthMaterial={wind.depth}
      raycast={noRaycast} frustumCulled={false} castShadow receiveShadow />
  </>;
}
