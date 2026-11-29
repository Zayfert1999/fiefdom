import { createContext, useContext, useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { PAINTERLY_PALETTE } from './renderPalette';
import { applySurfaceVariation } from './surfaceVariation';

type SurfaceMaterial = 'terrain' | 'structure' | 'preview' | 'slab';
export const PREVIEW_COLOR = '#4a90e2';

function createSurfaceMaterial(kind: SurfaceMaterial, wireframe: boolean) {
  const slab = kind === 'slab';
  const material = new THREE.MeshStandardMaterial({
    color: slab ? PAINTERLY_PALETTE.cityEarth : '#ffffff',
    roughness: 1,
    wireframe,
  });
  if (kind === 'preview') {
    material.emissive.set(PREVIEW_COLOR);
    material.emissiveIntensity = 0.1;
  }
  if (!slab) applySurfaceVariation(material, kind !== 'structure');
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
