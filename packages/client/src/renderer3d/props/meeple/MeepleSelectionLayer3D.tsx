/** Показывает модель выбранного типа фигурки в доступных точках тайла примерки. */
// Предлагает споты из геометрии размещённого экземпляра тайла.
// Использует порог перетаскивания доски, чтобы панорама не ставила мипла.
// 🔶 СПОТЫ ДЛЯ ВЫБОРА МИПЛА (аналог SVG MeepleSelectionLayer)
// В фазе unitAction на последнем тайле показываются полупрозрачные
// «призраки» миплов на каждой свободной фиче. Наведение окрашивает призрак
// в цвет игрока и увеличивает ×1.3, клик ставит временного мипла
// (selectUnitAction).
//
// Какие фичи доступны — логика SVG-слоя без изменений. В стор уходят
// координаты в системе [0, 100] (протокол прежний), но вычисленные из
// процедурной геометрии, а не из ручных данных.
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
import { availableUnitSpots } from './spotUtils';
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
        <UnitHitTarget name={`hit-${featureId}`} overlay={overlay} />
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
  const unitType = draft?.unitType;
  const terrain = useFieldTerrain();

  const target = useMemo(() => {
    if (!draft || !targetKey || !currentPlayer || !unitType) return null;
    const tile = board.get(targetKey);
    if (!tile) return null;

    const allowed = new Set(draft.actions.flatMap(action =>
      action.type === 'placeUnit' && action.unitType === unitType ? [action.featureId] : []));
    const spots = availableUnitSpots(tile, regionManager, currentPlayer, unitType)
      .filter(({ feature }) => allowed.has(feature.id))
      .map(({ feature, local, world, surfaceY }) => {
        // Поле с рельефом: призрак стоит на холме, а не на плоском уровне.
        const hill = feature.type === 'field' && terrain.tiles ? fieldSurfaceY(terrain, world.x, world.z) : null;
        return {
          featureId: feature.id,
          lying: feature.type === 'field',
          overlay: feature.type === 'monastery' || feature.type === 'garden',
          position: [world.x, hill ?? surfaceY, world.z] as [number, number, number],
          store: toStorePoint(local),
        };
      });
    return spots.length > 0 ? spots : null;
  }, [board, draft, targetKey, currentPlayer, regionManager, terrain, unitType]);

  if (!target || !currentPlayer || !unitType) return null;

  return (
    <>
      {target.map((spot) => (
        <SpotGhost
          key={spot.featureId}
          featureId={spot.featureId}
          unitType={unitType}
          lying={spot.lying}
          overlay={spot.overlay}
          position={spot.position}
          playerColor={currentPlayer.color}
          onSelect={() => selectUnitAction({ type: 'placeUnit', unitType, featureId: spot.featureId }, spot.store)}
        />
      ))}
    </>
  );
});
MeepleSelectionLayer3D.displayName = 'MeepleSelectionLayer3D';