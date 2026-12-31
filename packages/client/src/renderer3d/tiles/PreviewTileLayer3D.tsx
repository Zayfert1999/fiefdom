/** Размещает и анимирует примерку тайла на доске, добавляя рамку клетки и подсветку регионов. */
import { memo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { useCursor } from '@react-three/drei';
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import { tileYaw, type TileBundle } from '@/geometry/tile/tileMesh';
import { useGameStore } from '@/state/useGameStore';
import { FeatureOverlay } from '../overlays/FeatureOverlay';
import { FlatSquare, FrameOutline } from '../primitives';
import { PAINTERLY_PALETTE } from '../../theme/renderPalette';
import { useRegionHighlights } from '../overlays/useRegionHighlights';
import { getBundle } from '@/assets/tileGeometry';
import { getSolidMesh } from './solidTileMesh';
import { TileVisual3D } from './TileVisual3D';
import { useShadowCaster, useShadowInvalidation } from '../lighting/shadowInvalidation';
import { useSurfaceMaterial } from '../materials/surfaceMaterials';

const CLICK_DRAG_PX = 5;
/** На сколько тайл приподнят над доской, юниты */
const LIFT = 7;
const BOB = 1.2;
/** Скорость сглаживания поворота: ~300 мс (PREVIEW_ROTATION_DURATION) */
const ROTATION_RATE = 14;
const noRaycast = () => undefined;

interface PreviewBodyProps {
  bundle: TileBundle;
  templateId: string;
  seed?: string;
  x: number;
  y: number;
  displayRotation: number;
  onRotate: () => void;
}

const PreviewBody = memo(({ bundle, templateId, seed, x, y, displayRotation, onRotate }: PreviewBodyProps) => {
  // При смене клетки и повороте меняется только трансформация превью.
  const mesh = getSolidMesh(bundle);
  const bottomMaterial = useSurfaceMaterial('slab');
  const { preview } = useRegionHighlights();
  const [hovered, setHovered] = useState(false);
  useCursor(hovered);

  const slotColor = hovered ? PAINTERLY_PALETTE.previewBorderHover : PAINTERLY_PALETTE.previewBorder;

  const lifted = useRef<THREE.Group>(null);
  const yaw = useRef(tileYaw(displayRotation));
  const lift = useRef(0);
  const targetYaw = tileYaw(displayRotation);
  const invalidate = useShadowInvalidation();
  useShadowCaster(x, y);

  // Щит читает мировой поворот родителя в этом же кадре после анимации.
  useFrame(({ clock }, delta) => {
    const group = lifted.current;
    if (!group) return;
    const wasSettled = yaw.current === targetYaw && lift.current === LIFT;
    yaw.current = THREE.MathUtils.damp(yaw.current, targetYaw, ROTATION_RATE, delta);
    lift.current = THREE.MathUtils.damp(lift.current, LIFT, 10, delta);
    if (Math.abs(yaw.current - targetYaw) < 0.001) yaw.current = targetYaw;
    if (LIFT - lift.current < 0.02) lift.current = LIFT;
    // Амплитуда нарастает с подъёмом. Теневой проход использует ту же позу.
    const height = lift.current + Math.sin(clock.elapsedTime * 2) * BOB * (lift.current / LIFT);
    if (group.rotation.y === yaw.current && group.position.y === height) return;
    group.rotation.y = yaw.current;
    group.position.y = height;
    const justSettled = !wasSettled && yaw.current === targetYaw && lift.current === LIFT;
    invalidate?.(justSettled ? 'animation end' : 'animation', justSettled);
  }, -1);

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
        <TileVisual3D name="preview-tile" bundle={bundle} mesh={mesh} seed={seed} templateId={templateId} />
        {/* Обратная сторона дна заполняет тень поднятого тайла при свете сверху. */}
        <mesh name="preview-tile-bottom" rotation={[Math.PI / 2, 0, 0]} material={bottomMaterial}
          castShadow receiveShadow raycast={noRaycast}>
          <planeGeometry args={[TILE_SIZE, TILE_SIZE]} />
        </mesh>

        {preview.map((highlight) => (
          <FeatureOverlay
            key={highlight.featureId}
            mesh={mesh}
            featureId={highlight.featureId}
            colors={highlight.colors}
            show
          />
        ))}

      </group>
    </group>
  );
});
PreviewBody.displayName = 'PreviewBody';

export const PreviewTileLayer3D = memo(() => {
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
      onRotate={rotatePreview}
    />
  );
});
PreviewTileLayer3D.displayName = 'PreviewTileLayer3D';
