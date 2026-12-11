// packages/client/src/renderer3d/animations/PlacedTileAnimation3D.tsx
// Анимация использует бандл и природные пропсы экземпляра, который останется на доске.
// ============================================
// 🎬 АНИМАЦИЯ УСТАНОВКИ ТАЙЛА
// ============================================
// Когда приходит чужой ход, тайл не появляется сразу: он падает на клетку,
// вырастая с лёгким доворотом (0 → ×1.1 → ×1 за 0.5 с).
// Пока идёт анимация, тайл исключён из инстансов, подсветки и щитов доски
// (TilesLayer3D / ShieldsLayer3D / useRegionHighlights); мипл анимирует
// MeepleLayer3D. Сам placementAnimation сбрасывает GameBoard3D через 700 мс.
// ============================================
import { memo, useEffect, useRef } from 'react';
import type * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import { tileYaw, type TileBundle } from '@/geometry/tile/tileMesh';
import { TileMeshObject } from '@/renderer3d/tiles/TileMeshObjects';
import { useGameStore } from '@/state/useGameStore';
import { clamp01, easeOutCubic, lerp } from '../board/boardMath';
import type { ShieldResources } from '../props/shield/ShieldModel';
import { getBundle } from '@/assets/tileGeometry';
import { getSolidMesh } from '../tiles/solidTileMesh';
import { TileShields } from '../props/shield/ShieldsLayer3D';
import { TileNatureProps } from '../tiles/NatureProps';

const DURATION = 0.5;
const DROP_HEIGHT = 30;

interface DroppingTileProps {
  bundle: TileBundle;
  templateId: string;
  seed?: string;
  x: number;
  y: number;
  rotation: number;
  shields: ShieldResources;
}

const DroppingTile = memo(({ bundle, templateId, seed, x, y, rotation, shields }: DroppingTileProps) => {
  const clock = useThree((s) => s.clock);
  // Тот же бандл, что и у превью: анимация двигает группу целиком.
  const mesh = getSolidMesh(bundle);

  const group = useRef<THREE.Group>(null);
  const start = useRef<number | null>(null);
  useEffect(() => {
    start.current = clock.elapsedTime;
  }, [clock]);

  const baseYaw = tileYaw(rotation);

  useFrame((state) => {
    const node = group.current;
    if (!node) return;

    // До первого эффекта анимация считается ещё не начатой
    const p = start.current === null ? 0 : clamp01((state.clock.elapsedTime - start.current) / DURATION);

    // Масштаб 0 → 1.1 (60%) → 1, доворот −10° → 3° → 0°
    let scale: number;
    let wobbleDeg: number;
    if (p < 0.6) {
      const k = easeOutCubic(p / 0.6);
      scale = lerp(0.0001, 1.1, k);
      wobbleDeg = lerp(-10, 3, k);
    } else {
      const k = easeOutCubic((p - 0.6) / 0.4);
      scale = lerp(1.1, 1, k);
      wobbleDeg = lerp(3, 0, k);
    }

    node.scale.setScalar(scale);
    node.position.y = DROP_HEIGHT * (1 - easeOutCubic(p));
    // Положительный CSS-поворот — по часовой, в three это отрицательный yaw
    node.rotation.y = baseYaw - (wobbleDeg * Math.PI) / 180;
  });

  return (
    <group position={[x * TILE_SIZE, 0, y * TILE_SIZE]}>
      <group ref={group} scale={0.0001}>
        <TileMeshObject name="placing-tile" mesh={mesh} />
        <TileNatureProps bundle={bundle} seed={seed} solidMesh={mesh} />
        <TileShields templateId={templateId} bundle={bundle} resources={shields} />
      </group>
    </group>
  );
});
DroppingTile.displayName = 'DroppingTile';

export const PlacedTileAnimation3D = memo(({ shields }: { shields: ShieldResources }) => {
  const animation = useGameStore((s) => s.placementAnimation);
  const tile = animation?.tile;
  const bundle = tile ? getBundle(tile.templateId, tile.geometrySeed) : null;
  if (!animation || !tile || !bundle) return null;

  return (
    <DroppingTile
      key={`${tile.x},${tile.y},${animation.startTime}`}
      bundle={bundle}
      seed={tile.geometrySeed}
      templateId={tile.templateId}
      x={tile.x}
      y={tile.y}
      rotation={tile.rotation}
      shields={shields}
    />
  );
});
PlacedTileAnimation3D.displayName = 'PlacedTileAnimation3D';
