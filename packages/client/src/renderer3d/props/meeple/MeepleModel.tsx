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

function renderInForeground(renderer: THREE.WebGLRenderer): void {
  renderer.getContext().depthRange(0, 0.001);
}

function restoreDepthRange(renderer: THREE.WebGLRenderer): void {
  renderer.getContext().depthRange(0, 1);
}

export const MeepleFigure = memo(({ unitType, material, lying = false, overlay = false }: MeepleFigureProps) => {
  const model = getUnitModel(unitType);
  const geometry = useUnitGeometry(model) ?? fallbackGeometry;
  // Рисуем фигурку поверх здания, сохраняя проверку глубины между её гранями.
  const body = (
    <mesh
      name={model.bodyName}
      dispose={null}
      geometry={geometry}
      material={material}
      castShadow={!overlay}
      receiveShadow={!overlay}
      userData={{ meepleOverlayHit: overlay }}
      renderOrder={overlay ? 101 : 0}
      onBeforeRender={overlay ? renderInForeground : undefined}
      onAfterRender={overlay ? restoreDepthRange : undefined}
    />
  );

  if (lying) {
    return (
      <group position={lyingMeepleOffset(geometry.boundingBox!)} rotation={[-Math.PI / 2, 0, 0]}>
        {body}
      </group>
    );
  }

  return (
    <group rotation={[0, STAND_YAW, 0]}>
      {body}
    </group>
  );
});
MeepleFigure.displayName = 'MeepleFigure';
