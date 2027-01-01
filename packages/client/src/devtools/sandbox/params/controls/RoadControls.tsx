/** Настройки дорожной кладки, времени волны и ручного предпросмотра одного тайла. */
import { AVAILABLE_COLORS } from '@fiefdom/shared/game/constants';
import {
  ROAD_CURB_LIMITS,
  type RoadBollardParams, type RoadCurbParams,
} from '@/geometry/tile/roads/curbParams';
import { type RoadRenderParams } from '@/renderer3d/config/renderParams';
import { GEOMETRY_PARAMS } from '@/geometry/config/loadedGeometryParams';
import { ParamGroup } from '../ParamGroup';
import { paramsDiffer } from '../../state/paramsDiffer';
import { ParamCheckbox, ParamSelect, ParamNumber, ResetButton } from './base';

export interface RoadPreview {
  readonly completed: boolean;
  readonly colors: readonly string[];
  readonly render: RoadRenderParams;
  readonly bollards: RoadBollardParams;
}

const curbLabels = {
  blockLengthRatio: 'Длина блока', widthRatio: 'Ширина блока', heightRatio: 'Высота блока',
  gapRatio: 'Зазор', lengthVariation: 'Разброс длины', heightVariation: 'Разброс высоты',
} satisfies Record<keyof typeof ROAD_CURB_LIMITS, string>;
const colors = AVAILABLE_COLORS.map((value, i) => ({ value, label: `Игрок ${i + 1} · ${value}` }));
const noWinner = { value: '', label: 'Без победителя' };

export function CurbControls({ curbs, bollards, saved, onCurbs, onBollards }: {
  curbs: RoadCurbParams; bollards: RoadBollardParams; saved: { roadCurbs: RoadCurbParams; roadBollards: RoadBollardParams };
  onCurbs: (patch: Partial<RoadCurbParams>) => void; onBollards: (patch: Partial<RoadBollardParams>) => void;
}) {
  return <>
    <ParamGroup id="road-curbs" title="Бордюры дорог" changed={paramsDiffer(curbs, saved.roadCurbs)}>
      <ParamCheckbox label="Каменная кладка" checked={curbs.enabled} onChange={enabled => onCurbs({ enabled })} />
      {Object.keys(ROAD_CURB_LIMITS).map(field => {
        const key = field as keyof typeof ROAD_CURB_LIMITS;
        return <ParamNumber key={key} label={curbLabels[key]} value={curbs[key]} onChange={value => onCurbs({ [key]: value })} />;
      })}
      <ResetButton label="Сбросить бордюры" onClick={() => onCurbs(GEOMETRY_PARAMS.roadCurbs)} />
    </ParamGroup>
    <ParamGroup id="road-bollards" title="Дорожные столбики" changed={paramsDiffer(bollards, saved.roadBollards)}>
      <ParamCheckbox label="Показывать столбики" checked={bollards.enabled} onChange={enabled => onBollards({ enabled })} />
      <ParamNumber label="Высота" value={bollards.heightRatio} onChange={heightRatio => onBollards({ heightRatio })} />
      <ParamNumber label="Отступ от концов дороги" value={bollards.endClearanceRatio} onChange={endClearanceRatio => onBollards({ endClearanceRatio })} />
      <ResetButton label="Сбросить столбики" onClick={() => onBollards(GEOMETRY_PARAMS.roadBollards)} />
    </ParamGroup>
  </>;
}

const waveFields = [
  ['buildFraction', 'Доля времени региона'],
  ['minSpreadMs', 'Мин. время распространения (мс)'],
  ['maxSpreadMs', 'Макс. время распространения (мс)'],
  ['riseMs', 'Подъём одного камня (мс)'],
] as const;

export function RoadWaveControls({ preview, onRender, onCompleted, onColors }: {
  preview: RoadPreview; onRender: (patch: Partial<RoadRenderParams>) => void;
  onCompleted?: (value: boolean) => void; onColors: (colors: readonly string[]) => void;
}) {
  const { render } = preview;
  const first = preview.colors[0] ?? '';
  const second = preview.colors[1] ?? '';
  return <ParamGroup id="road-wave" title="Завершение дорог">
    <ParamCheckbox label="Анимация волны" checked={render.wave} onChange={wave => onRender({ wave })} />
    {waveFields.map(([key, label]) => (
      <ParamNumber key={key} label={label} value={render[key]} onChange={value => onRender({ [key]: value })} />
    ))}
    {onCompleted && <ParamCheckbox label="Предпросмотр завершённой дороги" checked={preview.completed} onChange={onCompleted} />}
    <ParamSelect label="Победитель" value={first} options={[noWinner, ...colors]}
      onChange={value => onColors(value ? [value, ...(second && second !== value ? [second] : [])] : [])} />
    {first && <ParamSelect label="Второй победитель" value={second} options={[noWinner, ...colors.filter(color => color.value !== first)]}
      onChange={value => onColors(value ? [first, value] : [first])} />}
  </ParamGroup>;
}
