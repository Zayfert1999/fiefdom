/** Настройки дорожной кладки, времени волны и ручного предпросмотра одного тайла. */
import { AVAILABLE_COLORS } from '@fiefdom/shared/game/constants';
import {
  ROAD_BOLLARD_LIMITS, ROAD_CURB_LIMITS,
  type RoadBollardParams, type RoadCurbParams,
} from '@/geometry/tile/roads/curbParams';
import { ROAD_RENDER_LIMITS, type RoadRenderParams } from '@/renderer3d/config/renderParams';
import { GEOMETRY_PARAMS } from '@/geometry/config/loadedGeometryParams';
import { ParamGroup, paramsDiffer } from '../ParamGroup';
import { ParamCheckbox, ParamSelect, ParamSlider, ResetButton } from './base';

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
      {Object.entries(ROAD_CURB_LIMITS).map(([field, [min, max]]) => {
        const key = field as keyof typeof ROAD_CURB_LIMITS;
        return <ParamSlider key={key} label={curbLabels[key]} value={curbs[key]} min={min} max={max}
          step={0.005} onChange={value => onCurbs({ [key]: value })} />;
      })}
      <ResetButton label="Сбросить бордюры" onClick={() => onCurbs(GEOMETRY_PARAMS.roadCurbs)} />
    </ParamGroup>
    <ParamGroup id="road-bollards" title="Дорожные столбики" changed={paramsDiffer(bollards, saved.roadBollards)}>
      <ParamCheckbox label="Показывать столбики" checked={bollards.enabled} onChange={enabled => onBollards({ enabled })} />
      <ParamSlider label="Высота" value={bollards.heightRatio} min={ROAD_BOLLARD_LIMITS.heightRatio[0]}
        max={ROAD_BOLLARD_LIMITS.heightRatio[1]} step={0.01} onChange={heightRatio => onBollards({ heightRatio })} />
      <ParamSlider label="Отступ от концов дороги" value={bollards.endClearanceRatio} min={ROAD_BOLLARD_LIMITS.endClearanceRatio[0]}
        max={ROAD_BOLLARD_LIMITS.endClearanceRatio[1]} step={0.01} onChange={endClearanceRatio => onBollards({ endClearanceRatio })} />
      <ResetButton label="Сбросить столбики" onClick={() => onBollards(GEOMETRY_PARAMS.roadBollards)} />
    </ParamGroup>
  </>;
}

const waveSliders = [
  ['buildFraction', 'Доля времени региона', 0.01],
  ['minSpreadMs', 'Мин. время распространения (мс)', 10],
  ['maxSpreadMs', 'Макс. время распространения (мс)', 10],
  ['riseMs', 'Подъём одного камня (мс)', 10],
] as const;

export function RoadWaveControls({ preview, onRender, onCompleted, onColors }: {
  preview: RoadPreview; onRender: (patch: Partial<RoadRenderParams>) => void;
  onCompleted?: (value: boolean) => void; onColors: (colors: readonly string[]) => void;
}) {
  const { render } = preview;
  const first = preview.colors[0] ?? '';
  const second = preview.colors[1] ?? '';
  return <ParamGroup id="road-wave" title="Завершение дорог">
    <ParamCheckbox label="Показывать благоустройство" checked={render.enabled} onChange={enabled => onRender({ enabled })} />
    <ParamCheckbox label="Показывать цвет игрока" checked={render.bollards} onChange={bollards => onRender({ bollards })} />
    <ParamCheckbox label="Анимация волны" checked={render.wave} onChange={wave => onRender({ wave })} />
    {waveSliders.map(([key, label, step]) => (
      <ParamSlider key={key} label={label} value={render[key]} min={ROAD_RENDER_LIMITS[key][0]}
        max={ROAD_RENDER_LIMITS[key][1]} step={step} onChange={value => onRender({ [key]: value })} />
    ))}
    {onCompleted && <ParamCheckbox label="Предпросмотр завершённой дороги" checked={preview.completed} onChange={onCompleted} />}
    <ParamSelect label="Победитель" value={first} options={[noWinner, ...colors]}
      onChange={value => onColors(value ? [value, ...(second && second !== value ? [second] : [])] : [])} />
    {first && <ParamSelect label="Второй победитель" value={second} options={[noWinner, ...colors.filter(color => color.value !== first)]}
      onChange={value => onColors(value ? [first, value] : [first])} />}
  </ParamGroup>;
}
