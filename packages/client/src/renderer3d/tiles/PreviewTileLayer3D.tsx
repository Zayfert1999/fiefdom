// packages/client/src/renderer3d/tiles/PreviewTileLayer3D.tsx
// Предпросмотр поворачивает тайл из руки вместе с природными пропсами.
// ============================================
// 👁️ ПРИМЕРКА ТАЙЛА
// ============================================
// Тайл парит над выбранной клеткой. Его щиты и штриховка вращаются вместе
// с ним, а рамка остаётся на земле и светлеет при наведении.
// ============================================
import { memo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { useCursor } from '@react-three/drei';
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import { tileYaw, type TileBundle } from '@/geometry/tile/tileMesh';
import { TileMeshObject } from '@/renderer3d/tiles/TileMeshObjects';
import { useGameStore } from '@/state/useGameStore';
import { FeatureOverlay } from '../overlays/FeatureOverlay';
import { FlatSquare, FrameOutline } from '../primitives';
import { PAINTERLY_PALETTE } from '../../theme/renderPalette';
import { useRegionHighlights } from '../overlays/useRegionHighlights';
import { getBundle } from '@/assets/tileGeometry';
import { getSolidMesh } from './solidTileMesh';
import { TileNatureProps } from './NatureProps';
import type { ShieldResources } from '../props/shield/ShieldModel';
import { TileShields } from '../props/shield/ShieldsLayer3D';

const CLICK_DRAG_PX = 5;
/** На сколько тайл приподнят над доской, юниты */
const LIFT = 7;
const BOB = 1.2;
/** Скорость сглаживания поворота: ~300 мс (PREVIEW_ROTATION_DURATION) */
const ROTATION_RATE = 14;
const REGION_OPACITY = 0.7;

interface PreviewBodyProps {
  bundle: TileBundle;
  templateId: string;
  seed?: string;
  x: number;
  y: number;
  displayRotation: number;
  shields: ShieldResources;
  onRotate: () => void;
}

const PreviewBody = memo(({ bundle, templateId, seed, x, y, displayRotation, shields, onRotate }: PreviewBodyProps) => {
  // При смене клетки и повороте меняется только трансформация превью.
  const mesh = getSolidMesh(bundle);
  const showRegions = useGameStore((s) => s.showRegions);
  const { preview } = useRegionHighlights();
  const [hovered, setHovered] = useState(false);
  useCursor(hovered);

  const slotColor = hovered ? PAINTERLY_PALETTE.previewBorderHover : PAINTERLY_PALETTE.previewBorder;

  const lifted = useRef<THREE.Group>(null);
  const yaw = useRef(tileYaw(displayRotation));
  const lift = useRef(0);
  const targetYaw = tileYaw(displayRotation);

  useFrame((state, delta) => {
    const group = lifted.current;
    if (!group) return;
    const t = state.clock.elapsedTime;

    yaw.current = THREE.MathUtils.damp(yaw.current, targetYaw, ROTATION_RATE, delta);
    lift.current = THREE.MathUtils.damp(lift.current, LIFT, 10, delta);

    group.rotation.y = yaw.current;
    group.position.y = lift.current + Math.sin(t * 2) * BOB;
  });

  return (
    <group position={[x * TILE_SIZE, 0, y * TILE_SIZE]}>
      <group name="preview-slot">
        <FlatSquare size={TILE_SIZE - 2} color={slotColor} opacity={hovered ? 0.12 : 0.07} y={0.32} />
        {/* Выступающий край читается из-под тайла при дальнем зуме. */}
        <FrameOutline size={TILE_SIZE + 3} color={slotColor} thickness={3.1} opacity={hovered ? 1 : 0.88} y={0.5} />
      </group>

      <group
        ref={lifted}
        onClick={(event) => {
          event.stopPropagation();
          if (event.delta > CLICK_DRAG_PX) return;
          onRotate();
        }}
        onPointerOver={(event) => {
          event.stopPropagation();
          setHovered(true);
        }}
        onPointerOut={() => setHovered(false)}
      >
        <TileMeshObject name="preview-tile" mesh={mesh} />
        <TileNatureProps bundle={bundle} seed={seed} solidMesh={mesh} />

        {preview.map((highlight) => (
          <FeatureOverlay
            key={highlight.featureId}
            mesh={mesh}
            featureId={highlight.featureId}
            colors={highlight.colors}
            opacity={showRegions ? REGION_OPACITY : 0}
          />
        ))}

        <TileShields templateId={templateId} bundle={bundle} resources={shields} />
      </group>
    </group>
  );
});
PreviewBody.displayName = 'PreviewBody';

export const PreviewTileLayer3D = memo(({ shields }: { shields: ShieldResources }) => {
  const previewTile = useGameStore((s) => s.previewTile);
  const rotatePreview = useGameStore((s) => s.rotatePreview);

  const bundle = previewTile ? getBundle(previewTile.tile.id, previewTile.tile.geometrySeed) : null;
  if (!previewTile || !bundle) return null;

  return (
    <PreviewBody
      // Новая клетка — новое «появление» тайла
      key={`${previewTile.x},${previewTile.y}`}
      bundle={bundle}
      seed={previewTile.tile.geometrySeed}
      templateId={previewTile.tile.id}
      x={previewTile.x}
      y={previewTile.y}
      displayRotation={previewTile.displayRotation}
      shields={shields}
      onRotate={rotatePreview}
    />
  );
});
PreviewTileLayer3D.displayName = 'PreviewTileLayer3D';
