/** Общий сдвиг пространственного поля Перлина для городов и дорог. */
import { memo } from 'react';
import { ParamSlider, ParamCheckbox, ResetButton } from './base';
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
    <ParamSlider
      label="Сдвиг X" value={params.offsetX} min={-50} max={50} step={0.1} disabled={disabled}
      onChange={(v) => onChange({ offsetX: v })}
    />
    <ParamSlider
      label="Сдвиг Y" value={params.offsetY} min={-50} max={50} step={0.1} disabled={disabled}
      onChange={(v) => onChange({ offsetY: v })}
    />
    <ResetButton onClick={onReset} label="↺ Сбросить сдвиг" />
  </ParamSection>
));
NoiseControls.displayName = 'NoiseControls';
