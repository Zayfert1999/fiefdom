/** Рисует миплов доски и временные копии из Presentation. */
// packages/client/src/renderer3d/props/meeple/MeepleLayer3D.tsx
// ============================================
// 🧍 МИППЛЫ НА ДОСКЕ (аналог SVG MeepleLayer)
// Споты рассчитываются из бандла конкретного экземпляра тайла.
// ============================================
// Два источника, как в SVG-слое после патча анимаций:
//   • миплы с доски (board) — живые;
//   • «призраки» (ghostMeeples) — миплы завершённых регионов. В состоянии они уже
//     сняты с доски и очки начислены, но анимация ещё идёт: ждущие (waiting) стоят на
//     месте, активные (active) исчезают с «+N». Анимация целиком живёт в presentationSlice
//     и не зависит от того, что сейчас лежит на доске.
//
// Сетевой мипл появляется на этапе падения, который переключает игровая доска.
//   • idle        — мипл «дышит» (масштаб и покачивание, 3 с);
//   • dropping    — падает сверху после тайла (анимация чужого хода);
//   • temporary   — материал как у призрака-спота выбора (полупрозрачный, лёгкая белая
//                   эмиссия), но в цвете мипла игрока; клик убирает мипла, наведение ×1.3;
//   • completing  — слегка вырастает, затем приподнимается и
//                   растворяется; над ним всплывает «+N».
//
// Мипл не вращается вместе с тайлом: ставится в повёрнутую точку спота, но смотрит
// всегда на юг (фермер лежит головой на север). Высота — поверхность фичи; для поля
// с рельефом — высота холма под спотом (fieldSurfaceY).
// ============================================
import { memo, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { Html, useCursor } from '@react-three/drei';
import { ANIMATION_TIMING, FINAL_SCORING_TIMING } from '@fiefdom/shared/game/animationTiming';
import type { FeatureType } from '@fiefdom/shared/game/types';
import type { CompletionAnimation } from '@/state/types';
import { useGameStore } from '@/state/useGameStore';
import { fieldSurfaceY, type BoardFieldTerrain } from '../../terrain/fieldTerrain';
import { clamp01, fromStorePoint, lerp, localToWorld } from '../../board/boardMath';
import { MEEPLE_HEIGHT, MeepleFigure, useMeepleMaterial } from './MeepleModel';
import { meepleSurfaceY, resolveMeepleSpot } from './spotUtils';
import { getBundle } from '@/assets/tileGeometry';
import { useFieldTerrain } from '../../terrain/useFieldTerrain';

/** Пока клик сдвинулся дальше этого (px) — это перетаскивание камеры, а не клик */
const CLICK_DRAG_PX = 5;

const IDLE_PERIOD = 3;
const DROP_DURATION = 0.4;
const HOVER_SCALE = 1.3;

const WHITE = new THREE.Color('#ffffff');

// Временный мипл: материал как у призрака-спота (MeepleSelectionLayer3D в покое), цвет — игрока
const TEMP_OPACITY = 0.8;
const TEMP_EMISSIVE_INTENSITY = 0.05;

type MeepleMode = 'idle' | 'temporary' | 'dropping';

interface MeepleItem {
  key: string;
  tileX: number;
  tileY: number;
  rotation: number;
  templateId: string;
  geometrySeed?: string;
  featureId: string;
  featureType: FeatureType | undefined;
  /** Координаты мипла в системе стора [0, 100] — запасной вариант, если у фичи нет вычисленного спота */
  stored: { x: number; y: number };
  color: string;
  mode: MeepleMode;
  completion?: CompletionAnimation;
  /** «+N» над мипл (только активный призрак победителя) */
  points?: number;
}

// ============================================
// 🧍 ОДИН МИПЛ
// ============================================
interface MeepleActor3DProps {
  item: MeepleItem;
  terrain: BoardFieldTerrain;
  onRemove: () => void;
}

const MeepleActor3D = memo(({ item, terrain, onRemove }: MeepleActor3DProps) => {
  const clock = useThree((s) => s.clock);
  const [hovered, setHovered] = useState(false);

  const { mode, completion } = item;
  const isTemporary = mode === 'temporary';
  const isDropping = mode === 'dropping';
  const lying = item.featureType === 'field';
  const timing = completion?.finalScoring ? FINAL_SCORING_TIMING : ANIMATION_TIMING;

  useCursor(isTemporary && hovered);

  // Позиция: спот из геометрии → поворот тайла → мир; высота — поверхность фичи
  const placement = useMemo(() => {
    const bundle = getBundle(item.templateId, item.geometrySeed);
    const local = resolveMeepleSpot(bundle, item.featureId, fromStorePoint(item.stored));
    if (!local) return null;

    const world = localToWorld(item.tileX, item.tileY, item.rotation, local);
    const type = item.featureType ?? 'field';
    const flat = meepleSurfaceY(bundle, item.featureId, type);
    // Поле с рельефом — не плоскость: ставим на холм под мипл
    const hill = type === 'field' && terrain.tiles ? fieldSurfaceY(terrain, world.x, world.z) : null;
    return { x: world.x, y: hill ?? flat, z: world.z };
  }, [item.templateId, item.geometrySeed, item.featureId, item.featureType, item.stored, item.tileX, item.tileY, item.rotation, terrain]);

  const overlay = item.featureType === 'monastery';
  const material = useMeepleMaterial(item.color, { transparent: true });

  const animated = useRef<THREE.Group>(null);
  const dropStart = useRef<number | null>(null);
  const hoverScale = useRef(1);

  useEffect(() => {
    dropStart.current = isDropping ? clock.elapsedTime : null;
  }, [isDropping, clock]);

  useFrame((state, delta) => {
    const group = animated.current;
    if (!group) return;
    const t = state.clock.elapsedTime;

    let scale: number;
    let lift = 0;
    let rotZ = 0;
    let opacity = 1;
    let glow = 0;

    if (isTemporary) {
      hoverScale.current = THREE.MathUtils.damp(hoverScale.current, hovered ? HOVER_SCALE : 1, 12, delta);
      scale = hoverScale.current;
      opacity = TEMP_OPACITY;
      glow = TEMP_EMISSIVE_INTENSITY;
    } else if (completion) {
      // Общая отметка старта сохраняет ход эффекта при пересоздании WebGL-сцены.
      const p = clamp01((Date.now() - completion.startTime) / timing.regionMs);
      const fraction = timing.meepleReturnFraction;
      if (p < fraction) {
        scale = lerp(1, 1.12, p / fraction);
      } else {
        const q = (p - fraction) / (1 - fraction);
        scale = lerp(1.12, 0.6, q);
        opacity = 1 - q;
        lift = 6 * q;
      }
    } else if (isDropping) {
      const elapsed = t - (dropStart.current ?? t);
      if (dropStart.current === null || elapsed < 0) {
        scale = 0.0001;
        opacity = 0;
      } else {
        const p = clamp01(elapsed / DROP_DURATION);
        if (p < 0.6) {
          const k = p / 0.6;
          scale = lerp(0.5, 1.05, k);
          lift = lerp(20, -2, k);
        } else {
          const k = (p - 0.6) / 0.4;
          scale = lerp(1.05, 1, k);
          lift = lerp(-2, 0, k);
        }
        opacity = clamp01(p / 0.6);
      }
    } else {
      const phase = (t % IDLE_PERIOD) / IDLE_PERIOD;
      scale = 1 + 0.06 * Math.sin(Math.PI * phase);
      rotZ = ((-1.5 * Math.PI) / 180) * Math.sin(2 * Math.PI * phase);
    }

    group.scale.setScalar(scale);
    group.position.y = lift;
    group.rotation.z = rotZ;
    material.opacity = opacity;
    material.emissive.copy(WHITE);
    material.emissiveIntensity = glow;
  });

  if (!placement) return null;

  return (
    <group position={[placement.x, placement.y, placement.z]}>
      <group
        ref={animated}
        onClick={
          isTemporary
            ? (event) => {
                event.stopPropagation();
                if (event.delta > CLICK_DRAG_PX) return;
                onRemove();
              }
            : undefined
        }
        onPointerOver={
          isTemporary
            ? (event) => {
                event.stopPropagation();
                setHovered(true);
              }
            : undefined
        }
        onPointerOut={isTemporary ? () => setHovered(false) : undefined}
      >
        <MeepleFigure material={material} lying={lying} overlay={overlay} />
      </group>

      {completion && item.points !== undefined && (
        <Html position={[0, MEEPLE_HEIGHT + 18, 0]} center zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}>
          <span className="board3d-points" style={{
            '--points-player-color': item.color,
            animationDuration: completion.finalScoring
              ? `${timing.regionMs * (1 - timing.scoreRevealFraction)}ms`
              : undefined,
          } as CSSProperties}>
            +{item.points}
          </span>
        </Html>
      )}
    </group>
  );
});
MeepleActor3D.displayName = 'MeepleActor3D';

// ============================================
// 🧍 СЛОЙ
// ============================================
export const MeepleLayer3D = memo(() => {
  const board = useGameStore((s) => s.board);
  const ghostMeeples = useGameStore((s) => s.ghostMeeples);
  const animations = useGameStore((s) => s.completionAnimations);
  const removePlacedMeeple = useGameStore((s) => s.removePlacedMeeple);
  const placementAnimation = useGameStore((s) => s.placementAnimation);
  const terrain = useFieldTerrain();

  const items = useMemo<MeepleItem[]>(() => {
    const result: MeepleItem[] = [];

    // Мипл с доски не рисуем, если тот же мипл уже показывает призрак
    // (между событием и state-update он мог ещё лежать на доске)
    const ghostKeys = new Set(ghostMeeples.map((g) => `${g.tileKey}:${g.featureId}`));

    for (const tile of board.values()) {
      const meeple = tile.meeple;
      if (!meeple) continue;
      if (ghostKeys.has(`${tile.x},${tile.y}:${meeple.featureId}`)) continue;

      const isDropping =
        placementAnimation?.meeple != null &&
        placementAnimation.tile?.x === tile.x &&
        placementAnimation.tile?.y === tile.y &&
        placementAnimation.meeple.featureId === meeple.featureId;
      if (isDropping && !placementAnimation?.meepleStarted) continue;

      result.push({
        key: `${tile.x},${tile.y}`,
        tileX: tile.x,
        tileY: tile.y,
        rotation: tile.rotation,
        templateId: tile.templateId,
        geometrySeed: tile.geometrySeed,
        featureId: meeple.featureId,
        featureType: tile.features.find((f) => f.id === meeple.featureId)?.type,
        stored: { x: meeple.x, y: meeple.y },
        color: meeple.color,
        mode: meeple.isTemporary === true ? 'temporary' : isDropping ? 'dropping' : 'idle',
      });
    }

    for (const ghost of ghostMeeples) {
      const tile = board.get(ghost.tileKey);
      if (!tile) continue; // тайла нет на доске — нечем определить спот

      const isDropping = placementAnimation?.tile?.x === tile.x && placementAnimation.tile.y === tile.y &&
        placementAnimation.meeple?.featureId === ghost.featureId;
      if (isDropping && !placementAnimation?.meepleStarted) continue;
      const completion = ghost.status === 'active'
        ? animations.find(animation => animation.region.rootKey === ghost.regionKey)
        : undefined;
      result.push({
        key: ghost.tileKey,
        tileX: tile.x,
        tileY: tile.y,
        rotation: ghost.rotation,
        templateId: tile.templateId,
        geometrySeed: tile.geometrySeed,
        featureId: ghost.featureId,
        featureType: ghost.featureType,
        stored: { x: ghost.x, y: ghost.y },
        color: ghost.color,
        mode: !completion && isDropping ? 'dropping' : 'idle',
        completion,
        points: completion && completion.scoreRevealed !== false ? ghost.points : undefined,
      });
    }

    return result;
  }, [animations, board, ghostMeeples, placementAnimation]);

  return (
    <>
      {items.map((item) => (
        <MeepleActor3D key={item.key} item={item} terrain={terrain} onRemove={removePlacedMeeple} />
      ))}
    </>
  );
});
MeepleLayer3D.displayName = 'MeepleLayer3D';
