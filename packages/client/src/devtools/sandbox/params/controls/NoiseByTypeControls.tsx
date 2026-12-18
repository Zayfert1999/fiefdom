/** Профили городских контуров и дорожных лент в общей конфигурации песочницы. */
import { memo } from 'react';
import type { CityNoiseSettings, RoadNoiseSettings } from '@/geometry/index.ts';
import type { GeometryParams } from '@/geometry/config/geometryParams';
import { GEOMETRY_PARAMS } from '@/geometry/config/loadedGeometryParams';
import { ParamNumber, ResetButton } from './base';
import { ParamSection } from '../ParamGroup';

interface Field<Key> {
  key: Key;
  label: string;
}

const CITY_FIELDS: readonly Field<keyof CityNoiseSettings>[] = [
  { key: 'areaAmplitude', label: 'Амплитуда' },
  { key: 'areaFrequency', label: 'Частота' },
  { key: 'fadeDistance', label: 'Дистанция затухания' },
];
const ROAD_FIELDS: readonly Field<keyof RoadNoiseSettings>[] = [
  { key: 'lineAmplitude', label: 'Амплитуда оси' },
  { key: 'lineFrequency', label: 'Частота' },
  { key: 'widthVariation', label: 'Вариация полуширины' },
  { key: 'endpointLockLength', label: 'Закреплённый участок' },
  { key: 'fadeDistance', label: 'Дистанция затухания' },
];

interface NoiseByTypeControlsProps {
  category: "all" | "general" | "city" | "road";
  byType: GeometryParams['noiseByType'];
  onChange: (next: GeometryParams['noiseByType']) => void;
  disabled?: boolean;
}

export const NoiseByTypeControls = memo(({ category, byType, onChange, disabled }: NoiseByTypeControlsProps) => (
  <ParamSection title="Настройки по типу фичи" defaultOpen={false}>
    {(category === "all" || category === "city") && <ParamSection title="Города">
      {CITY_FIELDS.map(({ key, ...field }) => (
        <ParamNumber key={key} {...field} value={byType.city[key]}
          disabled={disabled} onChange={(v) => onChange({ ...byType, city: { ...byType.city, [key]: v } })} />
      ))}
      <ResetButton onClick={() => onChange({ ...byType, city: GEOMETRY_PARAMS.noiseByType.city })} label="↺ Сбросить города" />
    </ParamSection>}
    {(category === "all" || category === "road") && <ParamSection title="Дороги">
      {ROAD_FIELDS.map(({ key, ...field }) => (
        <ParamNumber key={key} {...field} value={byType.road[key]}
          disabled={disabled} onChange={(v) => onChange({ ...byType, road: { ...byType.road, [key]: v } })} />
      ))}
      <ResetButton onClick={() => onChange({ ...byType, road: GEOMETRY_PARAMS.noiseByType.road })} label="↺ Сбросить дороги" />
    </ParamSection>}
  </ParamSection>
));
NoiseByTypeControls.displayName = 'NoiseByTypeControls';
