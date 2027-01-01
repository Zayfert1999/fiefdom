/** Контролы размещения миплов для пресета песочницы. */
import { memo } from 'react';
import { MUTED, ParamNumber, ResetButton } from './base';
import type {
  SpotParams,
} from '@/geometry/index.ts';

// 📍 СПОТЫ МИПЛОВ

interface SpotControlsProps {
  params: SpotParams;
  onChange: (patch: Partial<SpotParams>) => void;
  onReset: () => void;
}

export const SpotControls = memo(({ params, onChange, onReset }: SpotControlsProps) => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
    <div style={{ fontSize: 10.5, color: MUTED, lineHeight: 1.3 }}>
      Споты считаются из итоговой геометрии: город, монастырь и поле — «полюс недоступности»,
      дорога — середина видимого участка оси. Прежние ручные споты в данных не используются.
    </div>
    <ParamNumber
      label="Запас у спота" value={params.meepleRadius}
      hint="Радиус для аудита и резерва растительности. Отступ природы добавляется отдельно. На узкой дороге фигурка может выступать."
      onChange={(v) => onChange({ meepleRadius: v })}
    />
    <ParamNumber
      label="Отступ от щита" value={params.shieldClearance}
      hint="Радиус в единицах тайла. Круг вокруг щита исключается из области поиска городского спота."
      onChange={(v) => onChange({ shieldClearance: v })}
    />
    <ParamNumber
      label="Притяжение к центру" value={params.centerBias}
      hint="На широких фичах много равноценных точек. Небольшое притяжение к центроиду делает выбор симметричным. 0 — чистый polylabel."
      onChange={(v) => onChange({ centerBias: v })}
    />
    <ParamNumber
      label="Точность поиска" value={params.precision}
      hint="Меньше — точнее и медленнее."
      onChange={(v) => onChange({ precision: v })}
    />
    <ParamNumber
      label="Шаг выборки оси дороги" value={params.roadSampleStep}
      onChange={(v) => onChange({ roadSampleStep: v })}
    />
    <div><ResetButton onClick={onReset} label="↺ Сбросить споты" /></div>
  </div>
));
SpotControls.displayName = 'SpotControls';
