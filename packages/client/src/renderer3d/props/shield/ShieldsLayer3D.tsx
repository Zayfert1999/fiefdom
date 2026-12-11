/** Рисует щиты в локальных координатах из описания тайла. TileTransform применяет поворот и положение экземпляра на доске. */
import type { TileFeature } from '@fiefdom/shared/game/types';
import type { MeshParams } from '@/geometry/tile/tileMesh';
import { memo, useMemo } from 'react';
import { useGameStore } from '@/state/useGameStore';
import { BOARD_MESH_PARAMS } from '@/renderer3d/board/boardRenderSettings';
import { RENDER_PARAMS } from '@/renderer3d/config/renderParams';
import { getTileDefinition } from '@fiefdom/shared/content/tileData';
import { surfaceTopY, type LocalPoint } from '../../board/boardMath';
import { ShieldFigure, type ShieldResources } from './ShieldModel';
import { TileTransform } from '../../tiles/TileTransform';

export function getTileShields(templateId: string): LocalPoint[] {
  return featureShields(getTileDefinition(templateId)?.features ?? []);
}

function featureShields(features: readonly TileFeature[]): LocalPoint[] {
  return features.flatMap(feature => feature.type === 'city' && feature.shieldSpot ? [feature.shieldSpot] : []);
}

type TileShieldsProps = { resources: ShieldResources; meshParams?: MeshParams } & (
  { templateId: string; features?: never } | { templateId?: never; features: readonly TileFeature[] }
);

/** Игра читает шаблон из реестра, песочница передаёт фичи открытого JSON с поддержкой HMR. */
export const TileShields = memo(
  ({ templateId, features, resources, meshParams = BOARD_MESH_PARAMS }: TileShieldsProps) => {
    const shields = useMemo(() => features ? featureShields(features) : getTileShields(templateId), [features, templateId]);
    const y = surfaceTopY(meshParams, 'city') + RENDER_PARAMS.props.shields.lift;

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
        return (
          <TileTransform key={`${tile.x},${tile.y}`} x={tile.x} y={tile.y} rotation={tile.rotation}>
            <TileShields templateId={tile.templateId} resources={resources} />
          </TileTransform>
        );
      })}
    </>
  );
});
ShieldsLayer3D.displayName = 'ShieldsLayer3D';

