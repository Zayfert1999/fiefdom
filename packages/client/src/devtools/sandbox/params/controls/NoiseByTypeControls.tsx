/** Профили городских контуров и дорожных лент в общей конфигурации песочницы. */
import { memo } from 'react';
import type { CityNoiseSettings, RoadDeformationSettings } from '@/geometry/index.ts';
import type { GeometryParams } from '@/geometry/config/geometryParams';
import { GEOMETRY_PARAMS } from '@/geometry/config/loadedGeometryParams';
import { ParamNumber, ResetButton } from './base';

interface Field<Key> {
  key: Key;
  label: string;
}

const CITY_FIELDS: readonly Field<keyof CityNoiseSettings>[] = [
  { key: 'areaAmplitude', label: 'Амплитуда' },
  { key: 'areaFrequency', label: 'Частота' },
  { key: 'fadeDistance', label: 'Дистанция затухания' },
];
const ROAD_FIELDS: readonly Field<keyof RoadDeformationSettings>[] = [
  { key: 'deformationAmplitude', label: 'Основной изгиб' },
  { key: 'noiseAmplitude', label: 'Амплитуда Перлина' },
  { key: 'noiseFrequency', label: 'Частота' },
  { key: 'endpointLockLength', label: 'Закреплённый участок' },
];

interface NoiseByTypeControlsProps {
  category: 'city' | 'road';
  byType: GeometryParams['noiseByType'];
  onChange: (patch: Partial<GeometryParams['noiseByType']>) => void;
  disabled?: boolean;
}

export const NoiseByTypeControls = memo(({ category, byType, onChange, disabled }: NoiseByTypeControlsProps) => (
  <>
    {category === 'city' && <>
      {CITY_FIELDS.map(({ key, ...field }) => (
        <ParamNumber key={key} {...field} value={byType.city[key]}
          disabled={disabled} onChange={(v) => onChange({ city: { ...byType.city, [key]: v } })} />
      ))}
      <ResetButton onClick={() => onChange({ city: GEOMETRY_PARAMS.noiseByType.city })} label="↺ Сбросить шум контура" />
    </>}
    {category === 'road' && <>
      {ROAD_FIELDS.map(({ key, ...field }) => (
        <ParamNumber key={key} {...field} value={byType.road[key]}
          disabled={disabled} onChange={(v) => onChange({ road: { ...byType.road, [key]: v } })} />
      ))}
      <ResetButton onClick={() => onChange({ road: GEOMETRY_PARAMS.noiseByType.road })} label="↺ Сбросить деформацию" />
    </>}
  </>
));
NoiseByTypeControls.displayName = 'NoiseByTypeControls';
