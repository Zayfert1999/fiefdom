/** Общие материалы Painterly, включая покрытие с состояниями дорог и деформируемое полотно. */
import { RENDER_PARAMS } from '../config/renderParams';
import { createContext, useContext, useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { PAINTERLY_PALETTE } from '../../theme/renderPalette';
import { applySurfaceVariation } from './surfaceVariation';

type SurfaceMaterial = 'terrain' | 'roadTerrain' | 'structure' | 'slab';

export function createClothMaterial() {
  // Плоские нормали учитывают форму уже деформированных граней.
  const material = new THREE.MeshStandardMaterial({
    ...RENDER_PARAMS.materials.surface, flatShading: true, side: THREE.DoubleSide,
  });
  applySurfaceVariation(material, false);
  material.shadowSide = THREE.DoubleSide;
  return material;
}

function createSurfaceMaterial(kind: SurfaceMaterial, wireframe: boolean) {
  const slab = kind === 'slab';
  const material = new THREE.MeshStandardMaterial({
    color: slab ? PAINTERLY_PALETTE.cityEarth : '#ffffff',
    ...RENDER_PARAMS.materials.surface,
    wireframe,
  });
  if (!slab) applySurfaceVariation(material, kind !== 'structure', kind === 'roadTerrain');
  return material;
}

export function createBoardSurfaceMaterials() {
  const entries = new Map<string, THREE.MeshStandardMaterial>();
  return {
    get(kind: SurfaceMaterial, wireframe: boolean) {
      const key = `${kind}:${wireframe}`;
      let material = entries.get(key);
      if (!material) {
        material = createSurfaceMaterial(kind, wireframe);
        entries.set(key, material);
      }
      return material;
    },
    dispose() {
      for (const material of entries.values()) material.dispose();
    },
  };
}

export const BoardSurfaceMaterialsContext = createContext<ReturnType<typeof createBoardSurfaceMaterials> | null>(null);

export function useSurfaceMaterial(kind: SurfaceMaterial, wireframe = false): THREE.MeshStandardMaterial {
  const cache = useContext(BoardSurfaceMaterialsContext);
  const material = useMemo(
    () => cache?.get(kind, wireframe) ?? createSurfaceMaterial(kind, wireframe),
    [cache, kind, wireframe]
  );
  useEffect(() => {
    if (!cache) return () => material.dispose();
  }, [cache, material]);
  return material;
}
