// packages/client/src/renderer3d/props/shield/ShieldsLayer3D.tsx
// Использует споты щитов из геометрии размещённых экземпляров.
// ============================================
// 🛡️ ЩИТЫ (аналог SVG Shield в Tile.tsx)
// ============================================
// Какие города со щитом — решают данные тайла (shieldSpot), где именно
// стоит щит — геометрия: позицию считает computeTileSpots (spots.ts) у края
// ПРОЦЕДУРНОГО города, поэтому щит не вылезает за контур после шума. Если
// у бандла нет вычисленной позиции, берётся ручной shieldSpot из данных.
// ============================================
import { memo, useMemo } from 'react';
import type { TileBundle } from '@/geometry/tile/tileMesh';
import { useGameStore } from '@/state/useGameStore';
import { BOARD_MESH_PARAMS } from '@/renderer3d/board/boardRenderSettings';
import { getBundle } from '@/assets/tileGeometry';
import { getTileDefinition } from '@fiefdom/shared/content/tileData';
import { surfaceTopY, type LocalPoint } from '../../board/boardMath';
import { ShieldFigure, type ShieldResources } from './ShieldModel';
import { TileTransform } from '../../tiles/TileTransform';

/**
 * Насколько щит приподнят над поверхностью города. Щит парит над застройкой: дома (до ~11)
 * не заслоняют его. Стена выше — 14. Поставьте 0, чтобы вернуть щит на землю.
 */
export const SHIELD_LIFT = 16;

/** Щиты тайла в его локальных координатах (без поворота) */
export function getTileShields(templateId: string, bundle: TileBundle): LocalPoint[] {
  const definition = getTileDefinition(templateId);
  if (!definition) return [];

  const shields: LocalPoint[] = [];
  for (const feature of definition.features) {
    if (!feature.shieldSpot) continue;
    const computed = bundle.spots.get(feature.id)?.shield;
    shields.push(computed ? { x: computed[0], y: computed[1] } : feature.shieldSpot);
  }
  return shields;
}

/** Щиты одного тайла: рисуются внутри группы TileTransform */
export const TileShields = memo(
  ({ templateId, bundle, resources }: { templateId: string; bundle: TileBundle; resources: ShieldResources }) => {
    const shields = useMemo(() => getTileShields(templateId, bundle), [templateId, bundle]);
    const y = surfaceTopY(BOARD_MESH_PARAMS, 'city') + SHIELD_LIFT;

    return (
      <>
        {shields.map((spot, index) => (
          <group key={index} position={[spot.x, y, spot.y]}>
            <ShieldFigure resources={resources} />
          </group>
        ))}
      </>
    );
  }
);
TileShields.displayName = 'TileShields';

export const ShieldsLayer3D = memo(({ resources }: { resources: ShieldResources }) => {
  const board = useGameStore((s) => s.board);
  const skipKey = useGameStore((s) => {
    const tile = s.placementAnimation?.tile;
    return tile ? `${tile.x},${tile.y}` : null;
  });

  return (
    <>
      {[...board.values()].map((tile) => {
        if (`${tile.x},${tile.y}` === skipKey) return null;
        const bundle = getBundle(tile.templateId, tile.geometrySeed);
        if (!bundle) return null;
        return (
          <TileTransform key={`${tile.x},${tile.y}`} x={tile.x} y={tile.y} rotation={tile.rotation}>
            <TileShields templateId={tile.templateId} bundle={bundle} resources={resources} />
          </TileTransform>
        );
      })}
    </>
  );
});
ShieldsLayer3D.displayName = 'ShieldsLayer3D';

