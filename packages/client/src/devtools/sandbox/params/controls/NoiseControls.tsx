/** Общий сдвиг пространственного поля Перлина для городов и дорог. */
import { memo } from 'react';
import { ParamNumber, ParamCheckbox, ResetButton } from './base';
import { ParamSection } from '../ParamGroup';
import type { CommonNoiseSettings } from '@/geometry/index.ts';

interface NoiseControlsProps {
  params: CommonNoiseSettings;
  onChange: (patch: Partial<CommonNoiseSettings>) => void;
  onReset: () => void;
  disabled?: boolean;
}

export const NoiseControls = memo(({ params, onChange, onReset, disabled = false }: NoiseControlsProps) => (
  <ParamSection title="Общие параметры" defaultOpen={false}>
    <ParamCheckbox
      label="Сдвиг по seed" checked={params.useSeedOffset} disabled={disabled}
      hint="Сдвигает область выборки Перлина для каждого экземпляра тайла."
      onChange={(v) => onChange({ useSeedOffset: v })}
    />
    <ParamNumber
      label="Сдвиг X" value={params.offsetX} disabled={disabled}
      onChange={(v) => onChange({ offsetX: v })}
    />
    <ParamNumber
      label="Сдвиг Y" value={params.offsetY} disabled={disabled}
      onChange={(v) => onChange({ offsetY: v })}
    />
    <ResetButton onClick={onReset} label="↺ Сбросить сдвиг" />
  </ParamSection>
));
NoiseControls.displayName = 'NoiseControls';
