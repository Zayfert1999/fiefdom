/** Редактирует флаги и сохраняет общий файл настроек рендера, включая строительство дорог. */
import { useState } from 'react';
import { AVAILABLE_COLORS } from '@fiefdom/shared/game/constants';
import {
  DEFAULT_RENDER_PARAMS, FLAG_LIMITS, parseRenderParams, RENDER_PARAMS, RENDER_PARAMS_FILE,
  RENDER_PARAMS_ROUTE, resolveRenderParams, serializeRenderParams, type FlagWindParams, type RenderParams,
} from '@/renderer3d/config/renderParams';
import { ParamGroup } from '../ParamGroup';
import { SandboxParamsBar } from '../SandboxParamsBar';
import { ParamCheckbox, ParamSelect, ParamSlider } from './base';

const colors = AVAILABLE_COLORS.map((value, i) => ({ value, label: `Игрок ${i + 1} · ${value}` }));
const windSliders = [
  ['amplitude', 'Амплитуда основной волны', 0.005],
  ['frequency', 'Частота основной волны', 0.1],
  ['speed', 'Скорость основной волны', 0.1],
  ['secondaryAmplitude', 'Амплитуда дополнительной волны', 0.005],
  ['secondaryFrequency', 'Частота дополнительной волны', 0.1],
  ['secondarySpeed', 'Скорость дополнительной волны', 0.1],
] as const;

interface FlagControlsProps {
  params: RenderParams;
  onChange: (params: RenderParams) => void;
  color: string;
  onColorChange: (color: string) => void;
}

export function FlagControls({ params, onChange, color, onColorChange }: FlagControlsProps) {
  const [saved, setSaved] = useState(RENDER_PARAMS);
  const { flags } = params;
  const dirty = serializeRenderParams(saved) !== serializeRenderParams(params);
  const changeFlags = (patch: Partial<RenderParams['flags']>) =>
    onChange(resolveRenderParams({ ...params, flags: { ...flags, ...patch } }));
  const changeWind = (patch: Partial<FlagWindParams>) =>
    changeFlags({ wind: { ...flags.wind, ...patch } });

  return (
    <ParamGroup id="flags" title="Флаги" changed={dirty}>
      <ParamCheckbox label="Показывать флаги" checked={flags.enabled} onChange={enabled => changeFlags({ enabled })} />
      <ParamSlider label="Масштаб флагов" value={flags.scale} min={FLAG_LIMITS.scale[0]} max={FLAG_LIMITS.scale[1]}
        step={0.05} onChange={scale => changeFlags({ scale })} />
      <ParamSlider label="Момент появления флагов" value={flags.appearFrom} min={FLAG_LIMITS.appearFrom[0]}
        max={FLAG_LIMITS.appearFrom[1]} step={0.01} onChange={appearFrom => changeFlags({ appearFrom })} />
      <ParamSelect label="Цвет предпросмотра" value={color} options={colors} onChange={onColorChange} />
      <ParamCheckbox label="Ветер" checked={flags.wind.enabled} onChange={enabled => changeWind({ enabled })} />
      <ParamSlider label="Направление ветра (°)" value={flags.wind.directionDegrees} min={0} max={360} step={1}
        onChange={directionDegrees => changeWind({ directionDegrees })} />
      {windSliders.map(([key, label, step]) => (
        <ParamSlider key={key} label={label} value={flags.wind[key]} min={FLAG_LIMITS[key][0]}
          max={FLAG_LIMITS[key][1]} step={step} onChange={value => changeWind({ [key]: value })} />
      ))}
      <SandboxParamsBar params={params} filePath={RENDER_PARAMS_FILE} route={RENDER_PARAMS_ROUTE}
        dirty={dirty} fileWarnings={[]} parse={parseRenderParams} serialize={serializeRenderParams}
        onSaved={setSaved} onLoad={onChange} onRevert={() => onChange(saved)}
        onResetDefaults={() => onChange(DEFAULT_RENDER_PARAMS)} />
    </ParamGroup>
  );
}
