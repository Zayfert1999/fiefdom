// packages/client/src/renderer3d/overlays/RegionOverlayLayer3D.tsx
// Контуры подсветки берутся из бандлов экземпляров, входящих в регион.
// ============================================
// 🎨 ПОДСВЕТКА РЕГИОНОВ (аналог SVG RegionOverlay + CompletionOverlay)
// ============================================
// • RegionOverlayLayer3D — штриховка в цветах владельцев на фичах поставленных
//   тайлов (тайл-превью подсвечивает PreviewTileLayer3D, потому что вращается
//   вместе с ним). Поля с рельефом — это общие меши регионов (fieldTerrain.ts):
//   подсвечивается регион целиком. Включается/выключается флагом showRegions плавно.
// • CompletionOverlay3D — общий проход цвета по поверхности завершённого региона.
// ============================================
import { memo, useMemo } from 'react';
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import type { PlacedTile } from '@fiefdom/shared/game/types';
import type { FieldRegionMesh } from '@/geometry/terrain/fieldRegions';
import { useGameStore } from '@/state/useGameStore';
import { FeatureOverlay, SWEEP_AXIS, type CompletionSweep } from './FeatureOverlay';
import { parseFeatureKey } from '../board/boardMath';
import { useRegionHighlights } from './useRegionHighlights';
import { getBundle } from '@/assets/tileGeometry';
import { TileTransform } from '../tiles/TileTransform';
import { useFieldTerrain } from '../terrain/useFieldTerrain';

/** Базовая непрозрачность штриховки до поправки в FeatureOverlay */
const REGION_OPACITY = 0.7;
const COMPLETION_COLORS = ['#edc487'] as const;
const COMPLETION_OPACITY = 0.48;

interface CompletedTileFeature {
  key: string;
  tile: PlacedTile;
  featureId: string;
}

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

export const CompletionOverlay3D = memo(() => {
  const completionAnimations = useGameStore((s) => s.completionAnimations);
  const board = useGameStore((s) => s.board);
  const terrain = useFieldTerrain();

  const items = useMemo(() => {
    if (completionAnimations.length === 0) return [];

    const fieldByFeature = new Map<string, FieldRegionMesh>();
    for (const field of terrain.regions) {
      for (const key of field.featureKeys) fieldByFeature.set(key, field);
    }

    return completionAnimations.flatMap(({ region, startTime }) => {
      const fields = new Set<FieldRegionMesh>();
      const features: CompletedTileFeature[] = [];
      let min = Infinity;
      let max = -Infinity;
      for (const key of region.featureKeys) {
        const parts = parseFeatureKey(key);
        if (!parts) continue;
        const tile = board.get(`${parts.x},${parts.y}`);
        if (!tile) continue;
        const along = (tile.x + tile.y) * TILE_SIZE * SWEEP_AXIS;
        min = Math.min(min, along - TILE_SIZE * SWEEP_AXIS);
        max = Math.max(max, along + TILE_SIZE * SWEEP_AXIS);
        const field = fieldByFeature.get(key);
        if (field) fields.add(field);
        else features.push({ key, tile, featureId: parts.featureId });
      }
      if (min === Infinity) return [];
      const completion: CompletionSweep = { startTime, min, max };
      return [{ key: `${region.rootKey}|${startTime}`, completion, fields: [...fields], features }];
    });
  }, [completionAnimations, board, terrain]);

  return (
    <>
      {items.map(({ key, completion, fields, features }) => (
        <group key={key}>
          {fields.map((field) => (
            <FeatureOverlay
              key={field.signature}
              mesh={field.mesh}
              featureId={field.id}
              colors={COMPLETION_COLORS}
              opacity={COMPLETION_OPACITY}
              completion={completion}
            />
          ))}
          {features.map(({ key: featureKey, tile, featureId }) => {
            const bundle = getBundle(tile.templateId, tile.geometrySeed);
            if (!bundle) return null;
            return (
              <TileTransform key={featureKey} x={tile.x} y={tile.y} rotation={tile.rotation}>
                <FeatureOverlay
                  mesh={bundle.mesh}
                  featureId={featureId}
                  colors={COMPLETION_COLORS}
                  opacity={COMPLETION_OPACITY}
                  completion={completion}
                />
              </TileTransform>
            );
          })}
        </group>
      ))}
    </>
  );
});
CompletionOverlay3D.displayName = 'CompletionOverlay3D';