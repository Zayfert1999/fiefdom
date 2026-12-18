/** Редактирует флаги и сохраняет общий файл настроек рендера, включая строительство дорог. */
import { useState } from 'react';
import { AVAILABLE_COLORS } from '@fiefdom/shared/game/constants';
import {
  parseRenderParams, RENDER_PARAMS, RENDER_PARAMS_FILE,
  RENDER_PARAMS_ROUTE, serializeRenderParams, type FlagWindParams, type RenderParams,
} from '@/renderer3d/config/renderParams';
import { ParamGroup } from '../ParamGroup';
import { SandboxParamsBar } from '../SandboxParamsBar';
import { ParamCheckbox, ParamSelect, ParamNumber } from './base';

const colors = AVAILABLE_COLORS.map((value, i) => ({ value, label: `Игрок ${i + 1} · ${value}` }));
const windFields = [
  ['amplitude', 'Амплитуда основной волны'],
  ['frequency', 'Частота основной волны'],
  ['speed', 'Скорость основной волны'],
  ['secondaryAmplitude', 'Амплитуда дополнительной волны'],
  ['secondaryFrequency', 'Частота дополнительной волны'],
  ['secondarySpeed', 'Скорость дополнительной волны'],
] as const;

interface FlagControlsProps {
  params: RenderParams;
  onChange: (params: RenderParams) => void;
  color: string;
  onColorChange: (color: string) => void;
}

export function FlagControls({ params, onChange, color, onColorChange }: FlagControlsProps) {
  const [saved, setSaved] = useState(RENDER_PARAMS);
  const { flags } = params.props;
  const dirty = serializeRenderParams(saved) !== serializeRenderParams(params);
  const changeFlags = (patch: Partial<RenderParams['props']['flags']>) =>
    onChange({ ...params, props: { ...params.props, flags: { ...flags, ...patch } } });
  const changeWind = (patch: Partial<FlagWindParams>) =>
    changeFlags({ wind: { ...flags.wind, ...patch } });

  return (
    <ParamGroup id="flags" title="Флаги" changed={dirty}>
      <ParamCheckbox label="Показывать флаги" checked={flags.enabled} onChange={enabled => changeFlags({ enabled })} />
      <ParamNumber label="Масштаб флагов" value={flags.scale} onChange={scale => changeFlags({ scale })} />
      <ParamNumber label="Момент появления флагов" value={flags.appearFrom} onChange={appearFrom => changeFlags({ appearFrom })} />
      <ParamSelect label="Цвет предпросмотра" value={color} options={colors} onChange={onColorChange} />
      <ParamCheckbox label="Ветер" checked={flags.wind.enabled} onChange={enabled => changeWind({ enabled })} />
      <ParamNumber label="Направление ветра (°)" value={flags.wind.directionDegrees}
        onChange={directionDegrees => changeWind({ directionDegrees })} />
      {windFields.map(([key, label]) => (
        <ParamNumber key={key} label={label} value={flags.wind[key]} onChange={value => changeWind({ [key]: value })} />
      ))}
      <SandboxParamsBar params={params} filePath={RENDER_PARAMS_FILE} route={RENDER_PARAMS_ROUTE}
        dirty={dirty} fileWarnings={[]} parse={parseRenderParams} serialize={serializeRenderParams}
        onSaved={setSaved} onLoad={onChange} onRevert={() => onChange(saved)}
        onResetDefaults={() => onChange(RENDER_PARAMS)} />
    </ParamGroup>
  );
}
