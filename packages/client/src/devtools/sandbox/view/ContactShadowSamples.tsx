/** Показывает тестовые фигуры на игровых поверхностях Geometry Lab. */
import { useContext, useMemo, useRef } from 'react';
import type { TileFeature } from '@fiefdom/shared/game/types';
import type { TileBundle } from '@/geometry/tile/tileMesh';
import { BoardVisualOverridesContext } from '@/renderer3d/board/BoardCanvas';
import { localToWorld, surfaceTopY, featureSurface } from '@/renderer3d/board/boardMath';
import { UnitContactShadow } from '@/renderer3d/lighting/contactShadows/UnitContactShadow';
import { fieldContactMesh, unitContactSurface } from '@/renderer3d/lighting/contactShadows/unitContactSurface';
import { UnitBody, useMeepleMaterial, useUnitVisual } from '@/renderer3d/props/meeple/MeepleModel';
import { fieldSurfaceY, type BoardFieldTerrain } from '@/renderer3d/terrain/fieldTerrain';
import type { TilePlacement } from '@/renderer3d/tiles/TileMeshObjects';

interface Props {
  bundle: TileBundle;
  terrain: BoardFieldTerrain;
  features: readonly TileFeature[];
  tile: TilePlacement;
}

function ContactSample({ bundle, terrain, feature, tile }: Omit<Props, 'features'> & { feature: TileFeature }) {
  const { col, row, rotation, key } = tile;
  const { id, type } = feature;
  const field = type === 'field';
  const spot = bundle.spots.get(id)?.meeple;
  const ground = field ? fieldContactMesh(terrain.regions, `${key}:${id}`) : undefined;
  const surface = useMemo(() => unitContactSurface(bundle.mesh, ground, id, type, col, row, rotation),
    [bundle.mesh, ground, id, type, col, row, rotation]);
  const visual = useUnitVisual('meeple', field);
  const material = useMeepleMaterial('#b44838', { transparent: true });
  const animation = useRef({ lift: 0, opacity: 1 });
  if (!spot || !surface) return null;
  const world = localToWorld(col, row, rotation, { x: spot[0], y: spot[1] });
  const y = (field ? fieldSurfaceY(terrain, world.x, world.z) : null) ?? surfaceTopY(bundle.meshParams, featureSurface(type));
  const placement = { ...world, y };
  return <group position={[world.x, y, world.z]}>
    <UnitContactShadow visual={visual} surface={surface} placement={placement} animation={animation} />
    <UnitBody visual={visual} material={material} />
  </group>;
}

export function ContactShadowSamples({ features, ...props }: Props) {
  const show = useContext(BoardVisualOverridesContext)?.showContactSamples;
  if (!show) return null;
  const hasSpot = (feature: TileFeature) => props.bundle.spots.get(feature.id)?.meeple;
  const field = features.find(feature => feature.type === 'field' && hasSpot(feature));
  const standing = features.find(feature => feature.type === 'road' && hasSpot(feature)) ??
    features.find(feature => feature.type === 'city' && hasSpot(feature));
  return <>{[field, standing].map(feature => feature && <ContactSample key={feature.id} feature={feature} {...props} />)}</>;
}
