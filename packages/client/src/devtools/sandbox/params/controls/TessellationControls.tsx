// Регуляторы шага городских контуров, осей дорог и тесселяции прочих фич.
import { memo } from 'react';
import { ParamNumber, ResetButton } from './base';
import { GEOMETRY_PARAMS } from '@/geometry/config/loadedGeometryParams';
import { paramsDiffer } from '../../state/paramsDiffer';
import { ParamGroup } from '../ParamGroup';
import type {
  TessellationParams,
} from '@/geometry/index.ts';

// 📐 ТЕССЕЛЯЦИЯ

interface TessellationControlsProps {
  category: 'general' | 'city' | 'road';
  params: TessellationParams;
  onChange: (patch: Partial<TessellationParams>) => void;
  saved: TessellationParams;
}

function selectSection({ citySampleSpacing, roadSampleSpacing, ...general }: TessellationParams, category: TessellationControlsProps['category']) {
  switch (category) {
    case 'city': return { citySampleSpacing };
    case 'road': return { roadSampleSpacing };
    case 'general': return general;
  }
}

export const TessellationControls = memo(({ category, params, saved, onChange }: TessellationControlsProps) => (
  <ParamGroup id={`tessellation-${category}`} title={category === 'road' ? 'Дорожная сетка' : category === 'city' ? 'Сетка городского контура' : 'Тесселяция кривых'}
    changed={paramsDiffer(selectSection(params, category), selectSection(saved, category))}>
    {category === 'city' && <>
      <ParamNumber
        label="Шаг городского контура" value={params.citySampleSpacing}
        hint="Целевое расстояние между точками свободного контура в юнитах."
        onChange={(v) => onChange({ citySampleSpacing: v })}
      />
    </>}
    {category === 'general' && <>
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
      <ParamNumber
        label="Макс. точек в кольце" value={params.maxRingPoints}
        hint="При превышении плотность снижается автоматически."
        onChange={(v) => onChange({ maxRingPoints: v })}
      />
    </>}

    {category === 'road' && <>
      <ParamNumber
        label="Шаг дорожной сетки" value={params.roadSampleSpacing}
        hint="Целевое расстояние между сечениями вдоль оси дороги в юнитах."
        onChange={(v) => onChange({ roadSampleSpacing: v })}
      />
    </>}

    <ResetButton onClick={() => onChange(selectSection(GEOMETRY_PARAMS.tessellation, category))}
      label="↺ Сбросить тесселяцию раздела" />
  </ParamGroup>
));
TessellationControls.displayName = 'TessellationControls';
