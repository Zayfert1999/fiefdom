/** Отображает общий GLB-щит на доске, в примерке, песочнице и статическом кадре. */
import { memo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import type { Mesh } from 'three';
import { useSurfaceMaterial } from '../../materials/surfaceMaterials';
import { getTileModel } from '../../tiles/tileModelRegistry';
import { updateShieldTransform } from './shieldTransform';

const noRaycast = () => undefined;

export const ShieldFigure = memo(({ thumbnail = false }: { thumbnail?: boolean }) => {
  const marker = useRef<Mesh>(null);
  const { geometry, metadata: { bounds } } = getTileModel('shield');
  const material = useSurfaceMaterial('structure');
  const modelWidth = bounds.max[0] - bounds.min[0];

  useFrame(({ camera, size }) => {
    if (marker.current) updateShieldTransform(marker.current, camera, size.height, modelWidth, thumbnail);
  });

  // Геометрией владеет реестр, а материалом — общий контекст сцены.
  return <mesh name="shield-marker" ref={marker} geometry={geometry} material={material}
    userData={{ boardAOOverlay: true }} raycast={noRaycast} />;
});
ShieldFigure.displayName = 'ShieldFigure';
