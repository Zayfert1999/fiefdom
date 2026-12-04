/** Настройки шума по типу фичи. Дорожная секция управляет осью, шириной и затуханием у закреплений. */
import { memo } from 'react';
import { ParamSlider, ParamCheckbox } from './base';
import { ParamSection } from '../ParamGroup';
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
      { key: 'lineFrequency', label: 'Частота', min: 0.001, max: 0.1, step: 0.001 },
      { key: 'widthVariation', label: 'Вариация полуширины', min: 0, max: 15, step: 0.1 },
      { key: 'endpointLockLength', label: 'Закреплённый участок', min: 0, max: 50, step: 0.5 },
      { key: 'fadeDistance', label: 'Дистанция затухания', min: 1, max: 100, step: 0.5 },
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
          {type === 'road' ? <span>{title}</span> : (
            <ParamCheckbox label={`Свои настройки: ${title}`} checked={enabled} disabled={disabled} onChange={toggle} />
          )}
          {(enabled || type === 'road') &&
            fields.map((field) => (
              <ParamSlider
                key={field.key}
                label={field.label}
                value={override?.[field.key] ?? base[field.key]}
                min={field.min}
                max={field.max}
                step={field.step}
                hint={field.hint}
                disabled={disabled}
                onChange={(v) => onChange({ ...byType, [type]: { ...override, [field.key]: v } })}
              />
            ))}
        </div>
      );
    })}
  </ParamSection>
));
NoiseByTypeControls.displayName = 'NoiseByTypeControls';
