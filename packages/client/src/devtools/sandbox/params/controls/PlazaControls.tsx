/** Контролы формы дорожных площадей для пресета песочницы. */
import { memo } from 'react';
import { ParamNumber, ResetButton } from './base';
import type {
  PlazaParams,
} from '@/geometry/index.ts';

// ============================================
// 🏛 ПЛОЩАДИ НА ПЕРЕКРЁСТКАХ
// ============================================

interface PlazaControlsProps {
  params: PlazaParams;
  onChange: (patch: Partial<PlazaParams>) => void;
  onReset: () => void;
}

export const PlazaControls = memo(({ params, onChange, onReset }: PlazaControlsProps) => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
    <ParamNumber
      label="Глубина площади" value={params.depth}
      hint="Расстояние по оси дороги от центра перекрёстка до среза. Площадь идёт по самим краям дорог."
      onChange={(v) => onChange({ depth: v })}
    />
    <ParamNumber
      label="Радиус скругления углов" value={params.cornerRadius}
      hint="Сколько юнитов вдоль каждого края съедает скругление. Ограничен глубиной минус полуширина дороги. 0 — острые углы."
      onChange={(v) => onChange({ cornerRadius: v })}
    />
    <ParamNumber
      label="Скруглённость" value={params.cornerRoundness}
      hint="0 — угол срезан прямой, 1 — плавная кривая, касательная к краям дорог."
      onChange={(v) => onChange({ cornerRoundness: v })}
    />
    <ParamNumber
      label="Допуск перекрёстка" value={params.clusterTolerance}
      hint="Концы дорог ближе этого расстояния считаются одним перекрёстком."
      onChange={(v) => onChange({ clusterTolerance: v })}
    />
    <div><ResetButton onClick={onReset} label="↺ Сбросить площади" /></div>
  </div>
));
PlazaControls.displayName = 'PlazaControls';
