/** Каноническое представление одного тайла для примерки на доске и снимка в HUD. */
import { memo } from 'react';
import type { TileBundle, TileMeshData } from '@/geometry/tile/tileMesh';
import { TileShields } from '../props/shield/ShieldsLayer3D';
import { TileNatureProps } from './NatureProps';
import { TileMeshObject } from './TileMeshObjects';
import { getSolidMesh } from './solidTileMesh';

interface TileVisualProps {
  bundle: TileBundle;
  templateId: string;
  seed: string | undefined;
  thumbnail?: boolean;
  mesh?: TileMeshData;
  name?: string;
}

export const TileVisual3D = memo(({
  bundle, templateId, seed, thumbnail, mesh = getSolidMesh(bundle, thumbnail), name,
}: TileVisualProps) => (
  <>
    <TileMeshObject name={name} mesh={mesh} />
    <TileNatureProps bundle={bundle} seed={seed} solidMesh={mesh} />
    <TileShields templateId={templateId} meshParams={bundle.meshParams} thumbnail={thumbnail} />
  </>
));
TileVisual3D.displayName = 'TileVisual3D';
