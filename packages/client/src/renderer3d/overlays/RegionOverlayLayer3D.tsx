/** Штриховка занятых регионов по контурам на доске. */
// ШТРИХОВКА ВЛАДЕНИЯ РЕГИОНАМИ НА ДОСКЕ
// • RegionOverlayLayer3D — штриховка в цветах владельцев на фичах поставленных
//   тайлов (тайл-превью подсвечивает PreviewTileLayer3D, потому что вращается
//   вместе с ним). Поля с рельефом — это общие меши регионов (fieldTerrain.ts):
//   подсвечивается регион целиком, если это разрешено настройками партии.
import { memo } from 'react';
import { useGameStore } from '@/state/useGameStore';
import { FeatureOverlay } from './FeatureOverlay';
import { useRegionHighlights } from './useRegionHighlights';
import { getBundle } from '@/assets/tileGeometry';
import { TileTransform } from '../tiles/TileTransform';
import { useFieldTerrain } from '../terrain/useFieldTerrain';
import { selectFieldHighlights } from './regionHighlights';

/** Отладочная подсветка сохраняет прежнюю относительную интенсивность. */
const DEBUG_INTENSITY = 9 / 7;

export const RegionOverlayLayer3D = memo(({ debugFeature }: { debugFeature?: string }) => {
  const board = useGameStore((s) => s.board);
  const { byTile, fieldRegions } = useRegionHighlights();
  const selected = useGameStore(s => {
    const region = import.meta.env.DEV && debugFeature ? s.regionManager.getMetadata(debugFeature) : undefined;
    return region?.type === 'field' && !selectFieldHighlights(s) ? undefined : region;
  });
  const terrain = useFieldTerrain();
  const selectedFields = import.meta.env.DEV && selected ? terrain.regions.filter(region =>
    region.featureKeys.some(key => selected.featureKeys.has(key))) : [];
  const coveredFieldKeys = new Set(selectedFields.flatMap(region => region.featureKeys));

  return (
    <>
      {import.meta.env.DEV && selectedFields.map(region => (
        <FeatureOverlay key={region.signature} mesh={region.mesh} featureId={region.id}
          colors={['#78cfe5']} show intensity={DEBUG_INTENSITY} />
      ))}
      {import.meta.env.DEV && selected && [...selected.featureKeys].map(key => {
        if (coveredFieldKeys.has(key)) return null;
        const separator = key.indexOf(':');
        const tile = board.get(key.slice(0, separator));
        const bundle = tile && getBundle(tile.templateId, tile.geometrySeed);
        if (!tile || !bundle) return null;
        return <TileTransform key={key} x={tile.x} y={tile.y} rotation={tile.rotation}>
          <FeatureOverlay mesh={bundle.mesh} featureId={key.slice(separator + 1)}
            colors={['#78cfe5']} show intensity={DEBUG_INTENSITY} />
        </TileTransform>;
      })}
      {/* Поля с рельефом: меш региона уже в мировых координатах */}
      {fieldRegions.size > 0 && terrain.regions.map((region) => {
        const colors = fieldRegions.get(region.id);
        if (!colors) return null;
        return (
          <FeatureOverlay
            key={region.signature}
            mesh={region.mesh}
            featureId={region.id}
            colors={colors}
            show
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
                show
              />
            ))}
          </TileTransform>
        );
      })}
    </>
  );
});
RegionOverlayLayer3D.displayName = 'RegionOverlayLayer3D';
