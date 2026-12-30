/** Рисует фигурку из GLB её типа с цветом игрока и опорой на поверхность. */
import { memo, useEffect, useMemo } from 'react';
import * as THREE from 'three';
import type { UnitTypeId } from '@fiefdom/shared/game/unitRegistry';
import { getUnitModel, lyingMeepleOffset, useUnitGeometry } from './meepleGeometry';

/** Общая высота GLB мипла и аббата в игровых единицах (тайл — 100). */
export const MEEPLE_HEIGHT = 23.6;
/** Поворот стоящего мипла вокруг вертикали: +90° — влево (против часовой сверху), лицом на восток */
const STAND_YAW = Math.PI / 2;

/** Радиус 12-угольной зоны клика, покрывающей и лежащего фермера. */
export const MEEPLE_HIT_RADIUS = 15;

const fallbackGeometry = new THREE.BoxGeometry(12, 16, 6).translate(0, 8, 0);
fallbackGeometry.computeBoundingBox();
fallbackGeometry.computeBoundingSphere();

// 🎨 МАТЕРИАЛ
export interface MeepleMaterialOptions {
  /** Свечение (временный мипл, подсказка выбора) */
  emissive?: string;
  emissiveIntensity?: number;
  /** Полупрозрачность (призрачные споты выбора) */
  opacity?: number;
  /** Сортировать как прозрачный даже при opacity = 1 (мипл, у которого opacity анимируется) */
  transparent?: boolean;
}

/** Материал мипла: пересоздаётся при смене цвета, освобождается при размонтировании */
export function useMeepleMaterial(color: string, options: MeepleMaterialOptions = {}): THREE.MeshStandardMaterial {
  const { emissive = '#000000', emissiveIntensity = 0, opacity = 1, transparent = opacity < 1 } = options;

  const material = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color,
        roughness: 0.85,
        metalness: 0,
        toneMapped: false,
        emissive,
        emissiveIntensity,
        transparent,
        opacity,
      }),
    [color, emissive, emissiveIntensity, opacity, transparent]
  );

  useEffect(() => () => material.dispose(), [material]);
  return material;
}

// 🧍 ФИГУРКА
interface MeepleFigureProps {
  unitType: UnitTypeId;
  material: THREE.Material;
  /** Фермер: лежит на земле */
  lying?: boolean;
  overlay?: boolean;
}

export function useUnitVisual(unitType: UnitTypeId, lying: boolean, scale = 1, heading?: number) {
  const model = getUnitModel(unitType);
  const loaded = useUnitGeometry(model);
  const geometry = loaded ?? fallbackGeometry;
  return useMemo(() => {
    const localOffset = lying
      ? new THREE.Vector3(...lyingMeepleOffset(geometry.boundingBox!)).multiplyScalar(scale)
      : new THREE.Vector3();
    const pitch = lying ? -Math.PI / 2 : 0;
    const yaw = heading ?? (lying ? 0 : STAND_YAW);
    // Опора измеряется до поворота вокруг вертикали. Фигура и проекция
    // затем используют один поворот для центра основания и самого отпечатка.
    const transform = new THREE.Matrix4().makeRotationX(pitch)
      .scale(new THREE.Vector3(scale, scale, scale)).setPosition(localOffset);
    const offset = localOffset.applyMatrix4(new THREE.Matrix4().makeRotationY(yaw));
    return {
      geometry, loaded: !!loaded, offset, pitch, yaw, scale, name: model.bodyName, transform,
    };
  }, [geometry, loaded, lying, model.bodyName, scale, heading]);
}

export type UnitVisual = ReturnType<typeof useUnitVisual>;

function renderInForeground(renderer: THREE.WebGLRenderer): void {
  renderer.getContext().depthRange(0, 0.001);
}

function restoreDepthRange(renderer: THREE.WebGLRenderer): void {
  renderer.getContext().depthRange(0, 1);
}

export const UnitBody = memo(({ visual, material, overlay = false }: {
  visual: UnitVisual; material: THREE.Material; overlay?: boolean;
}) => {
  // Рисуем фигурку поверх здания, сохраняя проверку глубины между её гранями.
  return <group position={visual.offset} rotation={[visual.pitch, visual.yaw, 0, 'YXZ']} scale={visual.scale}>
    <mesh
      name={visual.name}
      dispose={null}
      geometry={visual.geometry}
      material={material}
      castShadow={false}
      receiveShadow={!overlay}
      userData={{ meepleOverlayHit: overlay }}
      renderOrder={overlay ? 101 : 0}
      onBeforeRender={overlay ? renderInForeground : undefined}
      onAfterRender={overlay ? restoreDepthRange : undefined}
    />
  </group>;
});
UnitBody.displayName = 'UnitBody';

export const MeepleFigure = memo(({ unitType, material, lying = false, overlay }: MeepleFigureProps) => {
  const visual = useUnitVisual(unitType, lying);
  return <UnitBody visual={visual} material={material} overlay={overlay} />;
});
MeepleFigure.displayName = 'MeepleFigure';
