/** Рисует миплов доски и временные копии из Presentation. */
// packages/client/src/renderer3d/props/meeple/MeepleLayer3D.tsx
// 🧍 МИППЛЫ НА ДОСКЕ (аналог SVG MeepleLayer)
// Споты рассчитываются из бандла конкретного экземпляра тайла.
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
import { getPlacedUnits } from '@fiefdom/shared/game/placedUnits';
import { memo, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { Html, useCursor } from '@react-three/drei';
import { scorePresentationTiming } from '@fiefdom/shared/game/animationTiming';
import { GARDEN_REGION_ID, type RegionType } from '@fiefdom/shared/game/types';
import type { UnitTypeId } from '@fiefdom/shared/game/unitRegistry';
import type { CompletionAnimation, UnitActionSelection } from '@/state/types';
import { useGameStore } from '@/state/useGameStore';
import { activeUnitDraft } from '@/state/unitActionSelectors';
import { sampleMeshHeight } from '@/geometry/tile/tileMesh';
import type { BoardFieldTerrain } from '../../terrain/fieldTerrain';
import { clamp01, fromStorePoint, lerp, localToWorld } from '../../board/boardMath';
import { unitTargetEvents } from '../../board/boardTap';
import { unitFrame } from './meepleGeometry';
import { UnitBody, useMeepleMaterial, useUnitVisual } from './MeepleModel';
import { UnitHitTarget } from './UnitHitTarget';
import { resolveMeeplePlacement } from './spotUtils';
import { getBundle } from '@/assets/tileGeometry';
import { useFieldTerrain } from '../../terrain/useFieldTerrain';
import { UnitContactShadow } from '../../lighting/contactShadows/UnitContactShadow';
import { fieldContactMesh, unitContactSurface } from '../../lighting/contactShadows/unitContactSurface';
import { getSolidMesh } from '../../tiles/solidTileMesh';

const IDLE_PERIOD = 3;
const DROP_DURATION = 0.4;
const HOVER_SCALE = 1.3;

const WHITE = new THREE.Color('#ffffff');
const RECALL_GLOW = new THREE.Color('#f1ce7b');

// Временный мипл: материал как у призрака-спота (MeepleSelectionLayer3D в покое), цвет — игрока
const TEMP_OPACITY = 0.8;
const TEMP_EMISSIVE_INTENSITY = 0.05;

type MeepleMode = 'idle' | 'temporary' | 'dropping';
type RecallAction = Extract<UnitActionSelection, { type: 'recallUnit' }>;

interface MeepleItem {
  key: string;
  tileX: number;
  tileY: number;
  rotation: number;
  templateId: string;
  geometrySeed?: string;
  unitType: UnitTypeId;
  featureId: string;
  featureType: RegionType | undefined;
  /** Координаты мипла в системе стора [0, 100] — запасной вариант, если у фичи нет вычисленного спота */
  stored: { x: number; y: number };
  color: string;
  mode: MeepleMode;
  completion?: CompletionAnimation;
  recall?: { action: RecallAction; emphasized: boolean; selected: boolean };
  /** «+N» над мипл (только активный призрак победителя) */
  points?: number;
}

// 🧍 ОДИН МИПЛ
interface MeepleActor3DProps {
  item: MeepleItem;
  terrain: BoardFieldTerrain;
  onSelect: () => void;
}

const MeepleActor3D = memo(({ item, terrain, onSelect }: MeepleActor3DProps) => {
  const clock = useThree((s) => s.clock);
  const [hovered, setHovered] = useState(false);

  const { mode, completion, recall } = item;
  const isTemporary = mode === 'temporary';
  const isDropping = mode === 'dropping';
  const lying = item.featureType === 'field';
  const isRecall = completion?.region.reason === 'recall';
  const timing = scorePresentationTiming(completion?.region.reason, completion?.finalScoring);

  const interactive = isTemporary || !!recall;
  useCursor(interactive && hovered);

  const { tileX, tileY, rotation, featureId, stored } = item;
  const type = item.featureType ?? 'field';
  const bundle = getBundle(item.templateId, item.geometrySeed);
  const fieldMesh = type === 'field' ? fieldContactMesh(terrain.regions, `${tileX},${tileY}:${featureId}`) : undefined;
  // Пока тайл падает, его собственный меш заменяет соответствующий участок поля.
  const localField = type === 'field' && !fieldMesh && bundle?.fieldsOmitted;
  const tileMesh = bundle && (isDropping || localField) ? getSolidMesh(bundle) : bundle?.mesh;
  const surface = useMemo(() => unitContactSurface(tileMesh, fieldMesh, featureId, type, tileX, tileY, rotation),
    [tileMesh, fieldMesh, featureId, type, tileX, tileY, rotation]);
  // Позиция: спот из геометрии → поворот тайла → мир; высота — поверхность фичи
  const placement = useMemo(() => {
    const anchor = resolveMeeplePlacement(bundle, featureId, type, fromStorePoint({ x: stored.x, y: stored.y }));
    if (!anchor) return null;

    const world = localToWorld(tileX, tileY, rotation, anchor.local);
    // Поле с рельефом — не плоскость: ставим на холм под мипл
    const hill = type !== 'field' ? null
      : fieldMesh ? sampleMeshHeight(fieldMesh, world.x, world.z)
      : tileMesh ? sampleMeshHeight(tileMesh, anchor.local.x, anchor.local.y) : null;
    return { x: world.x, y: hill ?? anchor.surfaceY, z: world.z };
  }, [bundle, featureId, type, stored.x, stored.y, tileX, tileY, rotation, fieldMesh, tileMesh]);

  const overlay = item.featureType === 'monastery' || item.featureType === 'garden';
  const material = useMeepleMaterial(item.color, { transparent: true });
  const visual = useUnitVisual(item.unitType, lying);

  const animated = useRef<THREE.Group>(null);
  const shadowAnimation = useRef({ lift: isDropping ? 1 : 0, opacity: isDropping ? 0 : 1 });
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
        if (isRecall) glow = 0.65 * Math.sin(Math.PI * p / fraction);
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
    const shadowLift = completion ? clamp01(lift / 6) : isDropping ? Math.max(clamp01(lift / 20), 1 - opacity) : 0;
    shadowAnimation.current.lift = shadowLift;
    shadowAnimation.current.opacity = Math.min(opacity, 1 - shadowLift);
    material.opacity = opacity;
    material.emissive.copy(isRecall ? RECALL_GLOW : WHITE);
    material.emissiveIntensity = recall ? (recall.selected || hovered ? 0.52 : recall.emphasized ? 0.26 : 0.12) : glow;
  });

  if (!placement) return null;

  return (
    <group position={[placement.x, placement.y, placement.z]}>
      {!overlay && <UnitContactShadow visual={visual} surface={surface} placement={placement}
        animation={shadowAnimation} temporary={isTemporary} />}
      <group
        ref={animated}
        {...(interactive ? unitTargetEvents(onSelect) : {})}
        onPointerOver={
          interactive
            ? (event) => {
                event.stopPropagation();
                setHovered(true);
              }
            : undefined
        }
        onPointerOut={interactive ? () => setHovered(false) : undefined}
      >
        <UnitBody visual={visual} material={material} overlay={overlay} />
        {interactive && <UnitHitTarget unitType={item.unitType} name={recall ? `recall-${item.key}` : `selected-${item.key}`} overlay={overlay} />}
      </group>

      {recall && <mesh name="recall-highlight" position={[0, 0.6, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={100}>
        <ringGeometry args={[recall.selected ? 12 : 13.5, 16, 32]} />
        <meshBasicMaterial color={recall.selected ? '#fff1be' : '#f1ce7b'} transparent
          opacity={recall.selected || recall.emphasized || hovered ? 0.95 : 0.6} depthTest={false} depthWrite={false} />
      </mesh>}

      {completion && item.points !== undefined && (
        <Html position={[0, unitFrame(item.unitType).height + 18, 0]} center zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}>
          <span className="board3d-points" style={{
            '--points-player-color': item.color,
            animationDuration: completion.finalScoring || isRecall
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

// 🧍 СЛОЙ
export const MeepleLayer3D = memo(() => {
  const board = useGameStore((s) => s.board);
  const ghostMeeples = useGameStore((s) => s.ghostMeeples);
  const animations = useGameStore((s) => s.completionAnimations);
  const clearUnitSelection = useGameStore((s) => s.clearUnitSelection);
  const selectUnitAction = useGameStore((s) => s.selectUnitAction);
  const draft = useGameStore(activeUnitDraft);
  const placementAnimation = useGameStore((s) => s.placementAnimation);
  const terrain = useFieldTerrain();

  const items = useMemo<MeepleItem[]>(() => {
    const result: MeepleItem[] = [];

    // Мипл с доски не рисуем, если тот же мипл уже показывает призрак
    // (между событием и state-update он мог ещё лежать на доске)
    const ghostKeys = new Set(ghostMeeples.map(ghost => `${ghost.tileKey}:${ghost.unitId}`));
    const recalls = new Map<string, RecallAction>(draft?.actions.flatMap(action =>
      action.type === 'recallUnit' ? [[`${action.tileKey}:${action.unitId}`, action] as const] : []));

    for (const tile of board.values()) {
      for (const meeple of getPlacedUnits(tile)) {
        const key = `${tile.x},${tile.y}:${meeple.id}`;
        if (ghostKeys.has(key)) continue;

        const isDropping =
          placementAnimation?.tile?.x === tile.x &&
          placementAnimation.tile?.y === tile.y &&
          placementAnimation.units.some(unit => unit.id === meeple.id);
        if (isDropping && !placementAnimation?.unitsStarted) continue;
        const action = recalls.get(key);
        const selected = draft?.selected;

        result.push({
          key: key,
          tileX: tile.x,
          tileY: tile.y,
          rotation: tile.rotation,
          templateId: tile.templateId,
          geometrySeed: tile.geometrySeed,
          unitType: meeple.unitType,
          featureId: meeple.featureId,
          featureType: tile.gardenCenter && meeple.featureId === GARDEN_REGION_ID
            ? 'garden' : tile.features.find((f) => f.id === meeple.featureId)?.type,
          stored: { x: meeple.x, y: meeple.y },
          color: meeple.color,
          mode: meeple.isTemporary === true ? 'temporary' : isDropping ? 'dropping' : 'idle',
          recall: action && !isDropping ? {
            action, emphasized: draft?.unitType === meeple.unitType,
            selected: selected?.type === 'recallUnit' && selected.tileKey === action.tileKey && selected.unitId === action.unitId,
          } : undefined,
        });
      }
    }

    for (const ghost of ghostMeeples) {
      const tile = board.get(ghost.tileKey);
      if (!tile) continue; // тайла нет на доске — нечем определить спот

      const isDropping = placementAnimation?.tile?.x === tile.x && placementAnimation.tile.y === tile.y &&
        placementAnimation.units.some(unit => unit.id === ghost.unitId);
      if (isDropping && !placementAnimation?.unitsStarted) continue;
      const completion = ghost.status === 'active'
        ? animations.find(animation => animation.region.rootKey === ghost.regionKey)
        : undefined;
      result.push({
        key: `${ghost.tileKey}:${ghost.unitId}`,
        tileX: tile.x,
        tileY: tile.y,
        rotation: ghost.rotation,
        templateId: tile.templateId,
        geometrySeed: tile.geometrySeed,
        unitType: ghost.unitType,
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
  }, [animations, board, draft, ghostMeeples, placementAnimation]);

  return (
    <>
      {items.map((item) => (
        <MeepleActor3D key={item.key} item={item} terrain={terrain}
          onSelect={item.recall ? () => selectUnitAction(item.recall!.action) : clearUnitSelection} />
      ))}
    </>
  );
});
MeepleLayer3D.displayName = 'MeepleLayer3D';
