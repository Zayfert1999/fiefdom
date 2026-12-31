/** Зона выбора фигурки с минимальным сенсорным диаметром в экранных пикселях. */
import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Mesh, Vector3 } from 'three';
import type { UnitTypeId } from '@fiefdom/shared/game/unitRegistry';
import { unitFrame } from './meepleGeometry';

const center = new Vector3();
const coarsePointer = typeof window !== 'undefined' ? window.matchMedia('(any-pointer: coarse)') : null;

export function UnitHitTarget({ name, overlay, unitType }: { name: string; overlay: boolean; unitType: UnitTypeId }) {
  const { height, hitRadius } = unitFrame(unitType);
  const mesh = useRef<Mesh>(null);
  useFrame(({ camera, size }) => {
    const target = mesh.current;
    if (!target || !coarsePointer?.matches) return;
    target.getWorldPosition(center).applyMatrix4(camera.matrixWorldInverse);
    const depth = camera.projectionMatrix.elements[15] === 0 ? -center.z : 1;
    const radius = 44 * Math.max(0, depth) / (size.height * camera.projectionMatrix.elements[5]);
    // Учитываем масштаб родителя при парении и увеличении наведённой фигуры.
    const parentScale = target.parent!.getWorldScale(center).x;
    target.scale.setScalar(Math.max(hitRadius, radius / parentScale));
  });
  return (
    <mesh ref={mesh} position={[0, height / 2, 0]} scale={hitRadius}
      name={name} userData={{ meepleOverlayHit: overlay }}>
      <sphereGeometry args={[1, 16, 12]} />
      <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} />
    </mesh>
  );
}
