/** Профили городских контуров и дорожных лент в общей конфигурации песочницы. */
import { memo } from 'react';
import type { CityNoiseSettings, RoadNoiseSettings } from '@/geometry/index.ts';
import type { GeometryParams } from '@/geometry/config/geometryParams';
import { GEOMETRY_PARAMS } from '@/geometry/config/loadedGeometryParams';
import { ParamSlider, ResetButton } from './base';
import { ParamSection } from '../ParamGroup';

interface Field<Key> {
  key: Key;
  label: string;
  min: number;
  max: number;
  step: number;
}

const CITY_FIELDS: readonly Field<keyof CityNoiseSettings>[] = [
  { key: 'areaAmplitude', label: 'Амплитуда', min: 0, max: 100, step: 0.1 },
  { key: 'areaFrequency', label: 'Частота', min: 0.001, max: 0.1, step: 0.001 },
  { key: 'fadeDistance', label: 'Дистанция затухания', min: 0, max: 100, step: 0.5 },
];
const ROAD_FIELDS: readonly Field<keyof RoadNoiseSettings>[] = [
  { key: 'lineAmplitude', label: 'Амплитуда оси', min: 0, max: 100, step: 0.1 },
  { key: 'lineFrequency', label: 'Частота', min: 0.001, max: 0.1, step: 0.001 },
  { key: 'widthVariation', label: 'Вариация полуширины', min: 0, max: 15, step: 0.1 },
  { key: 'endpointLockLength', label: 'Закреплённый участок', min: 0, max: 50, step: 0.5 },
  { key: 'fadeDistance', label: 'Дистанция затухания', min: 1, max: 100, step: 0.5 },
];

interface NoiseByTypeControlsProps {
  byType: GeometryParams['noiseByType'];
  onChange: (next: GeometryParams['noiseByType']) => void;
  disabled?: boolean;
}

export const NoiseByTypeControls = memo(({ byType, onChange, disabled }: NoiseByTypeControlsProps) => (
  <ParamSection title="Настройки по типу фичи" defaultOpen={false}>
    <ParamSection title="Города">
      {CITY_FIELDS.map(({ key, ...field }) => (
        <ParamSlider key={key} {...field} value={byType.city[key]}
          disabled={disabled} onChange={(v) => onChange({ ...byType, city: { ...byType.city, [key]: v } })} />
      ))}
      <ResetButton onClick={() => onChange({ ...byType, city: GEOMETRY_PARAMS.noiseByType.city })} label="↺ Сбросить города" />
    </ParamSection>
    <ParamSection title="Дороги">
      {ROAD_FIELDS.map(({ key, ...field }) => (
        <ParamSlider key={key} {...field} value={byType.road[key]}
          disabled={disabled} onChange={(v) => onChange({ ...byType, road: { ...byType.road, [key]: v } })} />
      ))}
      <ResetButton onClick={() => onChange({ ...byType, road: GEOMETRY_PARAMS.noiseByType.road })} label="↺ Сбросить дороги" />
    </ParamSection>
  </ParamSection>
));
NoiseByTypeControls.displayName = 'NoiseByTypeControls';
