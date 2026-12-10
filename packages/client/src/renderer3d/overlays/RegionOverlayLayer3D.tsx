// packages/client/src/renderer3d/overlays/RegionOverlayLayer3D.tsx
// Контуры подсветки берутся из бандлов экземпляров, входящих в регион.
// ============================================
// ШТРИХОВКА ВЛАДЕНИЯ РЕГИОНАМИ НА ДОСКЕ
// ============================================
// • RegionOverlayLayer3D — штриховка в цветах владельцев на фичах поставленных
//   тайлов (тайл-превью подсвечивает PreviewTileLayer3D, потому что вращается
//   вместе с ним). Поля с рельефом — это общие меши регионов (fieldTerrain.ts):
//   подсвечивается регион целиком. Включается/выключается флагом showRegions плавно.
// ============================================
import { memo } from 'react';
import { useGameStore } from '@/state/useGameStore';
import { FeatureOverlay } from './FeatureOverlay';
import { useRegionHighlights } from './useRegionHighlights';
import { getBundle } from '@/assets/tileGeometry';
import { TileTransform } from '../tiles/TileTransform';
import { useFieldTerrain } from '../terrain/useFieldTerrain';

/** Базовая непрозрачность штриховки до поправки в FeatureOverlay */
const REGION_OPACITY = 0.7;

export const RegionOverlayLayer3D = memo(() => {
  const board = useGameStore((s) => s.board);
  const showRegions = useGameStore((s) => s.showRegions);
  const { byTile, fieldRegions } = useRegionHighlights();
  const terrain = useFieldTerrain();

  return (
    <>
      {/* Поля с рельефом: меш региона уже в мировых координатах */}
      {terrain.regions.map((region) => {
        const colors = fieldRegions.get(region.id);
        if (!colors) return null;
        return (
          <FeatureOverlay
            key={region.signature}
            mesh={region.mesh}
            featureId={region.id}
            colors={colors}
            opacity={showRegions ? REGION_OPACITY : 0}
          />
        );
      })}

      {[...byTile.entries()].map(([tileKey, highlights]) => {
        const tile = board.get(tileKey);
        const bundle = tile ? getBundle(tile.templateId, tile.geometrySeed) : null;
        if (!tile || !bundle) return null;

        return (
          <TileTransform key={tileKey} x={tile.x} y={tile.y} rotation={tile.rotation}>
            {highlights.map((highlight) => (
              <FeatureOverlay
                key={highlight.featureId}
                mesh={bundle.mesh}
                featureId={highlight.featureId}
                colors={highlight.colors}
                opacity={showRegions ? REGION_OPACITY : 0}
              />
            ))}
          </TileTransform>
        );
      })}
    </>
  );
});
RegionOverlayLayer3D.displayName = 'RegionOverlayLayer3D';
