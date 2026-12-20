/** Ставит общий GLB-щит в авторской точке города, локальной для тайла. */
import type { TileFeature } from '@fiefdom/shared/game/types';
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import type { MeshParams } from '@/geometry/tile/tileMesh';
import { memo, useMemo } from 'react';
import { useGameStore } from '@/state/useGameStore';
import { BOARD_MESH_PARAMS } from '@/renderer3d/board/boardRenderSettings';
import { RENDER_PARAMS } from '@/renderer3d/config/renderParams';
import { getTileDefinition } from '@fiefdom/shared/content/tileData';
import { surfaceTopY, type LocalPoint } from '../../board/boardMath';
import { ShieldFigure } from './ShieldModel';
import { TileTransform } from '../../tiles/TileTransform';
import { getTileModel } from '../../tiles/tileModelRegistry';

export function getTileShields(templateId: string): LocalPoint[] {
  return featureShields(getTileDefinition(templateId)?.features ?? []);
}

function featureShields(features: readonly TileFeature[]): LocalPoint[] {
  return features.flatMap(feature => feature.type === 'city' && feature.shieldSpot ? [feature.shieldSpot] : []);
}

type TileShieldsProps = { meshParams?: MeshParams; thumbnail?: boolean } & (
  { templateId: string; features?: never } | { templateId?: never; features: readonly TileFeature[] }
);

/** Игра читает шаблон из реестра, песочница передаёт фичи открытого JSON с поддержкой HMR. */
export const TileShields = memo(
  ({ templateId, features, meshParams = BOARD_MESH_PARAMS, thumbnail }: TileShieldsProps) => {
    const shields = useMemo(() => features ? featureShields(features) : getTileShields(templateId), [features, templateId]);
    if (!shields.length) return null;
    // У GLB origin посередине высоты. Добавляем расстояние от него до
    // нижней кромки, чтобы задать высоту подвеса относительно основания щита.
    const bottom = getTileModel('shield').metadata.bounds.min[1] * TILE_SIZE;
    const y = surfaceTopY(meshParams, 'city') + RENDER_PARAMS.props.shields.lift - bottom;

    return (
      <>
        {shields.map((spot, index) => (
          <group key={index} position={[spot.x, y, spot.y]}>
            <ShieldFigure thumbnail={thumbnail} />
          </group>
        ))}
      </>
    );
  }
);
TileShields.displayName = 'TileShields';

export const ShieldsLayer3D = memo(() => {
  const board = useGameStore((s) => s.board);
  const skipKey = useGameStore((s) => {
    const tile = s.placementAnimation?.tile;
    return tile ? `${tile.x},${tile.y}` : null;
  });

  return (
    <>
      {[...board.values()].map((tile) => {
        if (`${tile.x},${tile.y}` === skipKey) return null;
        return (
          <TileTransform key={`${tile.x},${tile.y}`} x={tile.x} y={tile.y} rotation={tile.rotation}>
            <TileShields templateId={tile.templateId} />
          </TileTransform>
        );
      })}
    </>
  );
});
ShieldsLayer3D.displayName = 'ShieldsLayer3D';

