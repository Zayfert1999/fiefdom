/** Контролы формы дорожных перекрёстков для пресета песочницы. */
import { memo } from 'react';
import { ParamNumber, ResetButton } from './base';
import type {
  JunctionParams,
} from '@/geometry/index.ts';

// 🏛 ПЕРЕКРЁСТКИ

interface JunctionControlsProps {
  params: JunctionParams;
  onChange: (patch: Partial<JunctionParams>) => void;
  onReset: () => void;
}

export const JunctionControls = memo(({ params, onChange, onReset }: JunctionControlsProps) => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
    <ParamNumber
      label="Глубина перекрёстка" value={params.depth}
      hint="Расстояние по оси дороги от центра перекрёстка до среза. Перекрёсток соединяет поперечники дорог."
      onChange={(v) => onChange({ depth: v })}
    />
    <ParamNumber
      label="Радиус скругления углов" value={params.cornerRadius}
      hint="Длина скругления вдоль края. Ограничена расстоянием от поперечника до внутреннего угла. При нуле угол остаётся острым."
      onChange={(v) => onChange({ cornerRadius: v })}
    />
    <div><ResetButton onClick={onReset} label="↺ Сбросить перекрёстки" /></div>
  </div>
));
JunctionControls.displayName = 'JunctionControls';
