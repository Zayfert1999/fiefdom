// Регуляторы шага городских контуров, осей дорог и тесселяции прочих фич.
import { memo } from 'react';
import { ParamNumber, ResetButton } from './base';
import { ParamSection } from '../ParamGroup';
import type {
  TessellationParams,
} from '@/geometry/index.ts';

// 📐 ТЕССЕЛЯЦИЯ

interface TessellationControlsProps {
  category: "all" | "general" | "city" | "road";
  params: TessellationParams;
  onChange: (patch: Partial<TessellationParams>) => void;
  onReset: () => void;
}

export const TessellationControls = memo(({ category, params, onChange, onReset }: TessellationControlsProps) => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
    {(category === "all" || category === "city") && <ParamSection title="Города">
      <ParamNumber
        label="Шаг городского контура" value={params.citySampleSpacing}
        hint="Целевое расстояние между точками свободного контура в юнитах."
        onChange={(v) => onChange({ citySampleSpacing: v })}
      />
    </ParamSection>}
    {(category === "all" || category === "general") && <ParamSection title="Кривые Безье (прочие фичи)">
      <ParamNumber
        label="Плотность кривых" value={params.curveDensity}
        hint="Сегментов на юнит длины. Больше — гладче кривая и точнее нормали."
        onChange={(v) => onChange({ curveDensity: v })}
      />
      <ParamNumber
        label="Мин. сегментов на кривую" value={params.minCurveSegments}
        onChange={(v) => onChange({ minCurveSegments: v })}
      />
      <ParamNumber
        label="Макс. сегментов на кривую" value={params.maxCurveSegments}
        onChange={(v) => onChange({ maxCurveSegments: v })}
      />
    </ParamSection>}

    {(category === "all" || category === "road") && <ParamSection title="Дороги">
      <ParamNumber
        label="Шаг дорожной сетки" value={params.roadSampleSpacing}
        hint="Целевое расстояние между сечениями вдоль оси дороги в юнитах."
        onChange={(v) => onChange({ roadSampleSpacing: v })}
      />
    </ParamSection>}

    {(category === "all" || category === "general") && <ParamSection title="Лимиты точек">
      <ParamNumber
        label="Макс. точек в кольце" value={params.maxRingPoints}
        hint="При превышении плотность снижается автоматически."
        onChange={(v) => onChange({ maxRingPoints: v })}
      />
    </ParamSection>}

    <div><ResetButton onClick={onReset} label="↺ Сбросить всю тесселяцию" /></div>
  </div>
));
TessellationControls.displayName = 'TessellationControls';
