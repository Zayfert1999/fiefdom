import { createContext, useContext, useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { PAINTERLY_PALETTE } from './painterlySurfaces';
import { useRenderProfile, type RenderProfile } from './renderProfile';
import { BOARD_MESH_PARAMS } from './tileBundles';
import { applyPainterlySurface } from './surfaceVariation';

type SurfaceMaterial = 'terrain' | 'structure' | 'preview' | 'slab';
export const PREVIEW_COLOR = '#4a90e2';

function createSurfaceMaterial(profile: RenderProfile, kind: SurfaceMaterial, wireframe: boolean) {
  const painterly = profile === 'painterly';
  const slab = kind === 'slab';
  const material = new THREE.MeshStandardMaterial({
    color: slab ? painterly ? PAINTERLY_PALETTE.cityEarth : BOARD_MESH_PARAMS.colors.base : '#ffffff',
    vertexColors: !slab && !painterly,
    roughness: painterly ? 1 : slab ? 0.85 : 0.75,
    metalness: painterly ? 0 : slab ? 0.02 : 0.05,
    wireframe,
  });
  if (kind === 'preview') {
    material.emissive.set(PREVIEW_COLOR);
    material.emissiveIntensity = 0.1;
  }
  if (painterly && !slab) applyPainterlySurface(material, kind !== 'structure');
  return material;
}

export function createBoardSurfaceMaterials() {
  const entries = new Map<string, THREE.MeshStandardMaterial>();
  return {
    get(profile: RenderProfile, kind: SurfaceMaterial, wireframe: boolean) {
      const key = `${profile}:${kind}:${wireframe}`;
      let material = entries.get(key);
      if (!material) {
        material = createSurfaceMaterial(profile, kind, wireframe);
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
  const profile = useRenderProfile();
  const cache = useContext(BoardSurfaceMaterialsContext);
  const material = useMemo(
    () => cache?.get(profile, kind, wireframe) ?? createSurfaceMaterial(profile, kind, wireframe),
    [cache, profile, kind, wireframe]
  );
  useEffect(() => {
    if (!cache) return () => material.dispose();
  }, [cache, material]);
  return material;
}
