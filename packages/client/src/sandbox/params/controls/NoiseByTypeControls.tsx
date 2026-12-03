/** Редактор шума фич, профиля сквозных прямых и дополнительного отступа дороги. */
import { memo } from 'react';
import { ParamSlider, ParamCheckbox, ParamSelect } from './base';
import { ParamSection } from '../ParamGroup';
import { FADE_CURVE_OPTIONS } from './NoiseControls';
import type {
  NoiseByType,
  NoiseFeatureType,
  NoiseSettings,
} from '@/core/geometry';

// ============================================
// 🎚 ШУМ ПО ТИПУ ФИЧИ
// ============================================

interface TypeFieldSpec {
  key: { [K in keyof NoiseSettings]: NoiseSettings[K] extends number ? K : never }[keyof NoiseSettings];
  label: string;
  min: number;
  max: number;
  step: number;
  hint?: string;
}

const TYPE_SECTIONS: ReadonlyArray<{ type: NoiseFeatureType; title: string; fields: readonly TypeFieldSpec[] }> = [
  {
    type: 'city',
    title: 'Города',
    fields: [
      { key: 'areaAmplitude', label: 'Амплитуда', min: 0, max: 100, step: 0.1 },
      { key: 'areaFrequency', label: 'Частота', min: 0.005, max: 0.3, step: 0.005 },
    ],
  },
  {
    type: 'road',
    title: 'Дороги',
    fields: [
      { key: 'lineAmplitude', label: 'Амплитуда оси', min: 0, max: 100, step: 0.1 },
      {
        key: 'lineFrequency', label: 'Базовая частота', min: 0.005, max: 0.3, step: 0.005,
        hint: 'Частота оси до применения коэффициента сквозной прямой.',
      },
      { key: 'octaves', label: 'Октавы', min: 1, max: 8, step: 1 },
      {
        key: 'edgeFadeDistance', label: 'Базовая длина затухания', min: 0, max: 60, step: 1,
        hint: 'Длина до применения коэффициента сквозной прямой и ограничения по длине оси.',
      },
      { key: 'widthVariation', label: 'Вариация полуширины', min: 0, max: 15, step: 0.1 },
      { key: 'minTurnRadius', label: 'Целевой радиус поворота', min: 0, max: 50, step: 1 },
      { key: 'endpointLockLength', label: 'Закреплённый участок', min: 0.5, max: 50, step: 0.5 },
      { key: 'straightMultiplier', label: 'Амплитуда сквозной прямой ×', min: 0, max: 4, step: 0.05 },
      { key: 'straightFrequencyMultiplier', label: 'Частота сквозной прямой ×', min: 0.05, max: 4, step: 0.05 },
      { key: 'straightFadeMultiplier', label: 'Затухание сквозной прямой ×', min: 0, max: 6, step: 0.05 },
      { key: 'cornerMultiplier', label: 'Амплитуда поворота ×', min: 0, max: 4, step: 0.05 },
      { key: 'deadEndMultiplier', label: 'Амплитуда тупика ×', min: 0, max: 4, step: 0.05 },
      { key: 'cityApproachMultiplier', label: 'Амплитуда подхода к городу ×', min: 0, max: 4, step: 0.05 },
      { key: 'monasteryApproachMultiplier', label: 'Амплитуда подхода к монастырю ×', min: 0, max: 4, step: 0.05 },
      { key: 'junctionMultiplier', label: 'Амплитуда ветки перекрёстка ×', min: 0, max: 4, step: 0.05 },
    ],
  },
];

interface NoiseByTypeControlsProps {
  byType: NoiseByType;
  /** Общие настройки: показываются, пока тип не переопределён */
  base: NoiseSettings;
  onChange: (next: NoiseByType) => void;
  disabled?: boolean;
}

export const NoiseByTypeControls = memo(({ byType, base, onChange, disabled = false }: NoiseByTypeControlsProps) => (
  <ParamSection title="Настройки по типу фичи" defaultOpen={false}>
    {TYPE_SECTIONS.map(({ type, title, fields }) => {
      const override = byType[type];
      const enabled = override !== undefined;
      const hasRoadMargin = override?.clampToTile ?? base.clampToTile;

      // При включении копируем текущие общие значения, чтобы положение
      // ползунков и форма поверхности менялись только после редактирования.
      const toggle = (on: boolean): void => {
        const next: NoiseByType = { ...byType };
        if (on) {
          next[type] = Object.fromEntries(fields.map((f) => [f.key, base[f.key]])) as Partial<NoiseSettings>;
        } else {
          delete next[type];
        }
        onChange(next);
      };

      return (
        <div key={type} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <ParamCheckbox label={`Свои настройки: ${title}`} checked={enabled} disabled={disabled} onChange={toggle} />
          {enabled &&
            fields.map((field) => (
              <ParamSlider
                key={field.key}
                label={field.label}
                value={override[field.key] ?? base[field.key]}
                min={field.min}
                max={field.max}
                step={field.step}
                hint={field.hint}
                disabled={disabled}
                onChange={(v) => onChange({ ...byType, [type]: { ...override, [field.key]: v } })}
              />
            ))}
          {type === 'road' && override && (
            <>
              <ParamSelect
                label="Профиль затухания дороги"
                options={FADE_CURVE_OPTIONS}
                value={override.edgeFadeCurve ?? base.edgeFadeCurve}
                disabled={disabled}
                onChange={(v) => onChange({ ...byType, road: { ...override, edgeFadeCurve: v } })}
              />
              <ParamCheckbox
                label="Дополнительный отступ дороги"
                hint="Граница тайла проверяется всегда. Отступ ограничивает только новое смещение ленты."
                checked={hasRoadMargin}
                disabled={disabled}
                onChange={(v) => onChange({ ...byType, road: { ...override, clampToTile: v } })}
              />
              <ParamSlider
                label="Отступ дороги от края"
                value={override.clampMargin ?? base.clampMargin}
                min={0} max={50} step={0.1}
                disabled={disabled || !hasRoadMargin}
                onChange={(v) => onChange({ ...byType, road: { ...override, clampMargin: v } })}
              />
            </>
          )}
        </div>
      );
    })}
  </ParamSection>
));
NoiseByTypeControls.displayName = 'NoiseByTypeControls';
