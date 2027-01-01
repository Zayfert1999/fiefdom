/** Локальное сравнение материалов, контактных и динамических теней в Geometry Lab. */
import { updateDeviceSettings, useDeviceSettings } from '@/state/graphicsSettings';
import { useEffect, useState } from 'react';
import { AO_QUALITIES, MODEL_GRADIENT_KINDS, type ModelGradientKind,
  type VisualParams } from '@/renderer3d/config/renderParams';
import { paramsDiffer } from '../../state/paramsDiffer';
import { ParamGroup, ParamSection } from '../ParamGroup';
import { ParamCheckbox, ParamNumber, ParamSelect, ResetButton } from './base';
import type { ShadowDiagnostics } from '@/renderer3d/lighting/shadowInvalidation';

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
  cacheShadows: boolean;
  onCacheShadows: (enabled: boolean) => void;
  diagnostics: ShadowDiagnostics;
  samples: boolean;
  onSamples: (visible: boolean) => void;
}

function ShadowPasses({ diagnostics }: { diagnostics: ShadowDiagnostics }) {
  const [stats, setStats] = useState(diagnostics.read);
  useEffect(() => {
    const timer = setInterval(() => setStats(diagnostics.read()), 500);
    return () => clearInterval(timer);
  }, [diagnostics]);
  return <output data-shadow-updates={stats.updates} data-shadow-requests={stats.requests}>
    {stats.size ? `${stats.size} × ${stats.size} · ` : ''}
    проходов {stats.updates} ({stats.updatesPerSecond}/с), запросов {stats.requests}.
    {' '}Последний проход: {stats.lastReason ?? '—'}. Запрос: {stats.lastRequest ?? '—'}.
  </output>;
}

export function VisualEffectsControls({
  params, saved, onChange, shadows, onShadows, mask, onMask, cacheShadows, onCacheShadows, diagnostics, samples, onSamples,
}: Props) {
  const { fieldShading: field, modelGradient: model, ambientOcclusion: ao, unitContactShadows: contact, vignette } = params;
  const height = field.heightGradient;
  const changeField = (patch: Partial<typeof field>) => onChange({ ...params, fieldShading: { ...field, ...patch } });
  const changeHeight = (patch: Partial<typeof height>) => changeField({ heightGradient: { ...height, ...patch } });
  const changeModel = (patch: Partial<typeof model>) => onChange({ ...params, modelGradient: { ...model, ...patch } });
  const deviceAO = useDeviceSettings(state => state.ambientOcclusion);
  const changeAO = (patch: Partial<typeof ao>) => onChange({ ...params, ambientOcclusion: { ...ao, ...patch } });
  const changeContact = (patch: Partial<typeof contact>) => onChange({ ...params, unitContactShadows: { ...contact, ...patch } });
  const changeVignette = (patch: Partial<typeof vignette>) => onChange({ ...params, vignette: { ...vignette, ...patch } });

  return <>
    <ParamGroup id="visual-effects" title="Сравнение эффектов">
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        <ResetButton label="Отключить новые эффекты" onClick={() => {
          onChange({
            fieldShading: { heightGradient: { ...height, enabled: false }, flatShadingStrength: 0 },
            modelGradient: { ...model, enabled: false }, ambientOcclusion: { ...ao, enabled: false },
            unitContactShadows: { ...contact, enabled: false }, vignette: { ...vignette, enabled: false },
          });
          onMask(false);
        }} />
        <ResetButton label="Восстановить из конфигурации" onClick={() => {
          onChange(saved);
          onShadows(true);
          onCacheShadows(true);
          onMask(false);
        }} />
      </div>
    </ParamGroup>
    <ParamGroup id="sun-shadows" title="Солнечные тени" meta={shadows ? 'вкл' : 'выкл'}>
      <ParamCheckbox label="Динамические тени" checked={shadows} onChange={onShadows} />
      <ParamCheckbox label="Кешировать солнечную карту" checked={cacheShadows} onChange={onCacheShadows} />
      {shadows && <ResetButton label="Обновить солнечную карту" onClick={() => diagnostics.invalidate('manual')} />}
      <ShadowPasses diagnostics={diagnostics} />
    </ParamGroup>
    <ParamGroup id="contact-shadows" title="Контактные тени" changed={paramsDiffer(contact, saved.unitContactShadows)}>
      <ParamCheckbox label="Показать фигуры для сравнения" checked={samples} onChange={onSamples} />
      <ParamCheckbox label="Включить контактные тени" checked={contact.enabled} onChange={enabled => changeContact({ enabled })} />
      <label>Цвет тени <input type="color" value={contact.color} onChange={event => changeContact({ color: event.target.value })} /></label>
      <ParamNumber label="Интенсивность тени" value={contact.opacity} onChange={opacity => changeContact({ opacity })} />
      <ParamNumber label="Коэффициент ширины" value={contact.widthScale} onChange={widthScale => changeContact({ widthScale })} />
      <ParamNumber label="Коэффициент глубины" value={contact.depthScale} onChange={depthScale => changeContact({ depthScale })} />
      <ParamNumber label="Доля высоты основания" value={contact.baseHeightRatio} onChange={baseHeightRatio => changeContact({ baseHeightRatio })} />
      <ParamNumber label="Масштаб при подъёме" value={contact.liftScale} onChange={liftScale => changeContact({ liftScale })} />
      <ParamNumber label="Коэффициент смещения глубины" value={contact.polygonOffset.factor}
        onChange={factor => changeContact({ polygonOffset: { ...contact.polygonOffset, factor } })} />
      <ParamNumber label="Единицы смещения глубины" value={contact.polygonOffset.units}
        onChange={units => changeContact({ polygonOffset: { ...contact.polygonOffset, units } })} />
    </ParamGroup>
    <ParamGroup id="ambient-occlusion" title="Контактное затенение (AO)" changed={paramsDiffer(ao, saved.ambientOcclusion)}>
      <ParamCheckbox label="Разрешить N8AO в пресете" checked={ao.enabled} onChange={enabled => changeAO({ enabled })} />
      <ParamCheckbox label="AO на устройстве (включая игру)" checked={deviceAO} disabled={!ao.enabled}
        onChange={ambientOcclusion => updateDeviceSettings({ ambientOcclusion })} />
      <ParamCheckbox label="Только маска AO" checked={mask} onChange={onMask} disabled={!ao.enabled || !deviceAO} />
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
    </ParamGroup>
    <ParamGroup id="field-shading" title="Окраска и гранёность полей" changed={paramsDiffer(field, saved.fieldShading)}>
      <ParamCheckbox label="Окраска по высоте" checked={height.enabled} onChange={enabled => changeHeight({ enabled })} />
      <ParamNumber label="Яркость низин" value={height.lowBrightness} onChange={lowBrightness => changeHeight({ lowBrightness })} />
      <ParamNumber label="Яркость возвышенностей" value={height.highBrightness} onChange={highBrightness => changeHeight({ highBrightness })} />
      <ParamNumber label="Гранёность (0–1)" value={field.flatShadingStrength}
        onChange={flatShadingStrength => changeField({ flatShadingStrength })} />
    </ParamGroup>
    <ParamGroup id="model-gradient" title="Градиенты моделей" changed={paramsDiffer(model, saved.modelGradient)}>
      <ParamCheckbox label="Градиент моделей" checked={model.enabled} onChange={enabled => changeModel({ enabled })} />
      {MODEL_GRADIENT_KINDS.map(kind => <ParamSection key={kind} title={CATEGORY_LABELS[kind]}>
        <ParamNumber label="Яркость основания" value={model[kind][0]}
          onChange={value => changeModel({ [kind]: [value, model[kind][1]] })} />
        <ParamNumber label="Яркость верхушки" value={model[kind][1]}
          onChange={value => changeModel({ [kind]: [model[kind][0], value] })} />
      </ParamSection>)}
    </ParamGroup>
    <ParamGroup id="vignette" title="Виньетка" changed={paramsDiffer(vignette, saved.vignette)}>
      <ParamCheckbox label="Включить виньетку" checked={vignette.enabled} onChange={enabled => changeVignette({ enabled })} />
      <label>Цвет виньетки <input type="color" value={vignette.color} onChange={event => changeVignette({ color: event.target.value })} /></label>
      <ParamNumber label="Интенсивность виньетки" value={vignette.strength} onChange={strength => changeVignette({ strength })} />
      <ParamNumber label="Начало затухания" value={vignette.start} onChange={start => changeVignette({ start })} />
      <ParamNumber label="Окончание затухания" value={vignette.end} onChange={end => changeVignette({ end })} />
    </ParamGroup>
  </>;
}
