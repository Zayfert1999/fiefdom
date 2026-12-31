/** Показывает доступные цели на тайле и передаёт тип фигурки вместе с выбранной целью. */
import { memo, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { useCursor } from '@react-three/drei';
import type { UnitTypeId } from '@fiefdom/shared/game/unitRegistry';
import { useGameStore } from '@/state/useGameStore';
import { activeUnitDraft } from '@/state/unitActionSelectors';
import { toStorePoint } from '../../board/boardMath';
import { unitTargetEvents } from '../../board/boardTap';
import { MeepleFigure, useMeepleMaterial } from './MeepleModel';
import { UnitHitTarget } from './UnitHitTarget';
import { getUnitModel, useUnitGeometry } from './meepleGeometry';
import { draftPlacementSpots } from './spotUtils';
import { fieldSurfaceY } from '../../terrain/fieldTerrain';
import { useFieldTerrain } from '../../terrain/useFieldTerrain';

const HOVER_SCALE = 1.3;

interface SpotGhostProps {
  featureId: string;
  unitType: UnitTypeId;
  lying: boolean;
  overlay: boolean;
  position: [number, number, number];
  playerColor: string;
  onSelect: () => void;
}

const SpotGhost = memo(({ featureId, unitType, lying, overlay, position, playerColor, onSelect }: SpotGhostProps) => {
  const [hovered, setHovered] = useState(false);
  useCursor(hovered);

  // Загруженный призрак белый до наведения, временный маркер сразу окрашен в цвет игрока.
  const geometry = useUnitGeometry(getUnitModel(unitType));
  const color = hovered || !geometry ? playerColor : '#ffffff';
  const material = useMeepleMaterial(color, {
    opacity: hovered ? 1 : 0.8,
    emissive: color,
    emissiveIntensity: hovered ? 0.35 : 0.15,
  });

  const group = useRef<THREE.Group>(null);
  useFrame((state, delta) => {
    const g = group.current;
    if (!g) return;
    const target = hovered ? HOVER_SCALE : 1;
    g.scale.setScalar(THREE.MathUtils.damp(g.scale.x, target, 12, delta));
    // Лёгкое парение привлекает внимание к свободным спотам
    g.position.y = hovered ? 2 : 1 + Math.sin(state.clock.elapsedTime * 2.2 + position[0]) * 0.8;
  });

  return (
    <group position={position}>
      <group
        ref={group}
        onPointerOver={(event) => {
          event.stopPropagation();
          setHovered(true);
        }}
        onPointerOut={() => setHovered(false)}
        {...unitTargetEvents(onSelect)}
      >
        <MeepleFigure unitType={unitType} material={material} lying={lying} overlay={overlay} />
        <UnitHitTarget unitType={unitType} name={`hit-${featureId}`} overlay={overlay} />
      </group>
    </group>
  );
});
SpotGhost.displayName = 'SpotGhost';

export const MeepleSelectionLayer3D = memo(() => {
  const board = useGameStore((s) => s.board);
  const draft = useGameStore(activeUnitDraft);
  const targetKey = useGameStore(s => {
    const tile = s.moveSnapshot?.previewTile;
    return tile ? `${tile.x},${tile.y}` : null;
  });
  const currentPlayer = useGameStore((s) => s.players[s.currentTurn]);
  const regionManager = useGameStore((s) => s.regionManager);
  const selectUnitAction = useGameStore((s) => s.selectUnitAction);
  const terrain = useFieldTerrain();

  const target = useMemo(() => {
    if (!draft || !targetKey || !currentPlayer) return null;
    const tile = board.get(targetKey);
    if (!tile) return null;

    return draftPlacementSpots(tile, regionManager, currentPlayer, draft)
      .map(({ feature, unitType, local, world, surfaceY }) => {
        // Поле с рельефом: призрак стоит на холме, а не на плоском уровне.
        const hill = feature.type === 'field' && terrain.tiles ? fieldSurfaceY(terrain, world.x, world.z) : null;
        return {
          featureId: feature.id,
          unitType,
          lying: feature.type === 'field',
          overlay: feature.type === 'monastery' || feature.type === 'garden',
          position: [world.x, hill ?? surfaceY, world.z] as [number, number, number],
          store: toStorePoint(local),
        };
      });
  }, [board, draft, targetKey, currentPlayer, regionManager, terrain]);

  if (!target || !currentPlayer) return null;

  return (
    <>
      {target.map((spot) => (
        <SpotGhost
          key={spot.featureId}
          featureId={spot.featureId}
          unitType={spot.unitType}
          lying={spot.lying}
          overlay={spot.overlay}
          position={spot.position}
          playerColor={currentPlayer.color}
          onSelect={() => selectUnitAction({ type: 'placeUnit', unitType: spot.unitType, featureId: spot.featureId }, spot.store)}
        />
      ))}
    </>
  );
});
MeepleSelectionLayer3D.displayName = 'MeepleSelectionLayer3D';