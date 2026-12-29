/** Локальное сравнение материалов, контактных и динамических теней в Geometry Lab. */
import { AO_QUALITIES, MODEL_GRADIENT_KINDS, type ModelGradientKind,
  type VisualParams } from '@/renderer3d/config/renderParams';
import { ParamGroup, ParamSection } from '../ParamGroup';
import { ParamCheckbox, ParamNumber, ParamSelect, ResetButton } from './base';

const CATEGORY_LABELS: Record<ModelGradientKind, string> = {
  walls: 'Стены', towers: 'Башни', gates: 'Ворота', buildings: 'Здания', roofs: 'Крыши',
  trees: 'Деревья', bushes: 'Кусты', rocks: 'Камни', monastery: 'Монастыри', garden: 'Сады',
  wells: 'Колодцы и фонтаны', roadProps: 'Дорожные декорации',
};
const QUALITY_OPTIONS = AO_QUALITIES.map(value => ({ value, label: value }));

interface Props {
  params: VisualParams;
  saved: VisualParams;
  onChange: (params: VisualParams) => void;
  shadows: boolean;
  onShadows: (enabled: boolean) => void;
  mask: boolean;
  onMask: (enabled: boolean) => void;
}

export function VisualEffectsControls({ params, saved, onChange, shadows, onShadows, mask, onMask }: Props) {
  const { fieldShading: field, modelGradient: model, ambientOcclusion: ao } = params;
  const height = field.heightGradient;
  const changeField = (patch: Partial<typeof field>) => onChange({ ...params, fieldShading: { ...field, ...patch } });
  const changeHeight = (patch: Partial<typeof height>) => changeField({ heightGradient: { ...height, ...patch } });
  const changeModel = (patch: Partial<typeof model>) => onChange({ ...params, modelGradient: { ...model, ...patch } });
  const changeAO = (patch: Partial<typeof ao>) => onChange({ ...params, ambientOcclusion: { ...ao, ...patch } });

  return <ParamGroup id="visual-effects" title="Визуальные эффекты">
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
      <ResetButton label="Отключить новые эффекты" onClick={() => {
        onChange({
          fieldShading: { heightGradient: { ...height, enabled: false }, flatShadingStrength: 0 },
          modelGradient: { ...model, enabled: false }, ambientOcclusion: { ...ao, enabled: false },
        });
        onMask(false);
      }} />
      <ResetButton label="Восстановить из конфигурации" onClick={() => {
        onChange(saved);
        onShadows(true);
        onMask(false);
      }} />
    </div>
    <ParamCheckbox label="Динамические тени" checked={shadows} onChange={onShadows} />
    <ParamSection title="Ambient Occlusion" defaultOpen>
      <ParamCheckbox label="Включить N8AO" checked={ao.enabled} onChange={enabled => changeAO({ enabled })} />
      <ParamCheckbox label="Только маска AO" checked={mask} onChange={onMask} disabled={!ao.enabled} />
      <ParamNumber label="Интенсивность AO" value={ao.intensity} onChange={intensity => changeAO({ intensity })} />
      <ParamNumber label="Радиус AO (доля тайла)" value={ao.radiusTileRatio}
        onChange={radiusTileRatio => changeAO({ radiusTileRatio })} />
      {(['desktop', 'mobile'] as const).map(profile => {
        const label = profile === 'desktop' ? 'ПК' : 'Мобильный';
        return <ParamSection key={profile} title={label} defaultOpen={profile === 'desktop'}>
          <ParamSelect label={`Качество AO · ${label}`} value={ao[profile].quality} options={QUALITY_OPTIONS}
            onChange={quality => changeAO({ [profile]: { ...ao[profile], quality } })} />
          <ParamCheckbox label={`Половинное разрешение · ${label}`} checked={ao[profile].halfRes}
            onChange={halfRes => changeAO({ [profile]: { ...ao[profile], halfRes } })} />
        </ParamSection>;
      })}
    </ParamSection>
    <ParamSection title="Поля" defaultOpen>
      <ParamCheckbox label="Окраска по высоте" checked={height.enabled} onChange={enabled => changeHeight({ enabled })} />
      <ParamNumber label="Яркость низин" value={height.lowBrightness} onChange={lowBrightness => changeHeight({ lowBrightness })} />
      <ParamNumber label="Яркость возвышенностей" value={height.highBrightness} onChange={highBrightness => changeHeight({ highBrightness })} />
      <ParamNumber label="Гранёность (0–1)" value={field.flatShadingStrength}
        onChange={flatShadingStrength => changeField({ flatShadingStrength })} />
    </ParamSection>
    <ParamSection title="Модели" defaultOpen>
      <ParamCheckbox label="Градиент моделей" checked={model.enabled} onChange={enabled => changeModel({ enabled })} />
      {MODEL_GRADIENT_KINDS.map(kind => <ParamSection key={kind} title={CATEGORY_LABELS[kind]}>
        <ParamNumber label="Яркость основания" value={model[kind][0]}
          onChange={value => changeModel({ [kind]: [value, model[kind][1]] })} />
        <ParamNumber label="Яркость верхушки" value={model[kind][1]}
          onChange={value => changeModel({ [kind]: [model[kind][0], value] })} />
      </ParamSection>)}
    </ParamSection>
  </ParamGroup>;
}
