// packages/client/src/renderer3d/cities/walls/CityWallsLayer3D.tsx
// ============================================
// 🏰 СЛОЙ ГОРОДСКИХ СТЕН
// ============================================
// Все города доски используют общие часы и материалы ветра.
// Стена с башнями, воротами и зубцами вокруг каждого завершённого города.
//
// Когда и как видна стена (по состоянию показа подсчёта очков):
//   • регион ещё в очереди анимаций (queuedRegionKeys)  → стены нет;
//   • регион сейчас играет анимацию (completionAnimations) → стена растёт «из земли»
//     за riseFraction от длительности анимации региона;
//   • иначе (давно завершён, загрузка, реконнект, пропуск анимаций) → полная высота.
//
// Рост считается по часам каждый кадр (CityWallMeshObject), без перерисовки React.
// В рейкасте стены не участвуют: клики по клеткам и пикинг фич идут как раньше.
// ============================================
import { memo, useCallback, useEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import { getCityFlagModel } from '@/renderer3d/tiles/tileModelRegistry';
import { createFlagWind } from './flagWind';
import { getRegionWinners } from '@fiefdom/shared/game/scoring';
import { CityFlags } from './CityFlags';
import { ANIMATION_TIMING } from '@fiefdom/shared/game/animationTiming';
import { wallGrowthAt } from '@/geometry/city/walls/wallParams';
import { CityWallMeshObject } from '@/renderer3d/cities/walls/CityWallMeshObject';
import { useGameStore } from '@/state/useGameStore';
import { WALL_BASE_Y, WALL_PARAMS, type BoardCityWall } from './cityWalls';
import { useCityWalls } from './useCityWalls';

/** Сколько длится рост стен (мс) */
const RISE_MS = ANIMATION_TIMING.regionMs * WALL_PARAMS.riseFraction;

type WallStatus = 'queued' | 'active' | 'done';

interface AnimatedWallProps {
  wind: ReturnType<typeof createFlagWind>;
  wall: BoardCityWall;
  status: WallStatus;
  /** Начало анимации региона (Date.now()); у остальных статусов не используется */
  startTime: number;
}

const AnimatedWall = memo(({ wall, status, startTime, wind }: AnimatedWallProps) => {
  const manager = useGameStore(s => s.regionManager);
  const players = useGameStore(s => s.players);
  const colors = useMemo(() => {
    const meta = manager.getMetadata(wall.rootKey);
    const winners = meta ? getRegionWinners(meta.meepleCounts) : [];
    // Порядок игроков стабилен и после сериализации карты миплов.
    return players.filter(player => winners.includes(player.id)).map(player => player.color);
  }, [manager, players, wall.rootKey]);
  const growth = useCallback((): number => {
    if (status === 'queued') return 0;
    if (status === 'active') return wallGrowthAt(Date.now() - startTime, RISE_MS);
    return 1;
  }, [status, startTime]);

  return <>
    <CityWallMeshObject model={wall.model} baseY={WALL_BASE_Y} growth={growth} />
    {colors.length > 0 && wall.model.towers.length > 0 &&
      <CityFlags towers={wall.model.towers} colors={colors} baseY={WALL_BASE_Y} growth={growth} wind={wind} />}
  </>;
});
AnimatedWall.displayName = 'AnimatedWall';

export const CityWallsLayer3D = memo(() => {
  const wind = useMemo(() => createFlagWind(getCityFlagModel().cloth.boundingBox!), []);
  useFrame(({ clock }) => { wind.time.value = clock.elapsedTime; });
  useEffect(() => () => {
    wind.fabric.dispose();
    wind.depth.dispose();
  }, [wind]);
  const walls = useCityWalls();
  const queued = useGameStore((s) => s.queuedRegionKeys);
  const animations = useGameStore((s) => s.completionAnimations);

  if (walls.length === 0) return null;

  return (
    <>
      {walls.map((wall) => {
        const animation = animations.find((a) => a.region.rootKey === wall.rootKey);
        const status: WallStatus = animation ? 'active' : queued.includes(wall.rootKey) ? 'queued' : 'done';
        return (
          <AnimatedWall
            key={wall.model.signature}
            wall={wall}
            wind={wind}
            status={status}
            startTime={animation?.startTime ?? 0}
          />
        );
      })}
    </>
  );
});
CityWallsLayer3D.displayName = 'CityWallsLayer3D';
