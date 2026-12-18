/** Контролы стен, башен и ворот в песочнице. */
import { memo } from 'react';
import { ParamNumber, ParamCheckbox, ResetButton } from './base';
import { ParamSection } from '../ParamGroup';
import { type WallParams } from '@/geometry/city/walls/wallParams';

// ============================================
// 🏰 ГОРОДСКИЕ СТЕНЫ
// ============================================

import type { WallParamsPatch } from '../../state/useSandboxParams';

interface WallControlsProps {
  params: WallParams;
  riseFraction: number;
  onRiseFraction: (value: number) => void;
  onChange: (patch: WallParamsPatch) => void;
  onReset: () => void;
}

/** Параметры стен не пересобирают тайлы: смотреть результат — во вкладке «3D доска» */
export const WallControls = memo(({ params, riseFraction, onRiseFraction, onChange, onReset }: WallControlsProps) => {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <ParamSection title="Общее" defaultOpen>
        <ParamCheckbox
          label="Строить стены" checked={params.enabled}
          hint="Стены получают только завершённые (замкнутые) города. Результат — во вкладке «3D доска»."
          onChange={(v) => onChange({ enabled: v })}
        />
        <ParamCheckbox
          label="Обносить внутренние кольца" checked={params.innerRings}
          hint="Если город обнимает поле или монастырь, вокруг них тоже встаёт стена."
          onChange={(v) => onChange({ innerRings: v })}
        />
        <ParamNumber
          label="Рост из земли (доля анимации)" value={riseFraction}
          hint="За какую часть анимации завершения региона стены вырастают на полную высоту."
          onChange={onRiseFraction}
        />
      </ParamSection>

      <ParamSection title="Стена">
        <ParamNumber
          label="Толщина" value={params.wall.width}
          hint="Стена центрирована по контуру города: половина толщины над городом, половина над полем."
          onChange={(v) => onChange({ wall: { width: v } })}
        />
        <ParamNumber
          label="Высота" value={params.wall.height}
          onChange={(v) => onChange({ wall: { height: v } })}
        />
        <ParamNumber
          label="Заглубление основания" value={params.wall.sink}
          hint="Основание уходит под поверхность, чтобы на неровностях поля не было щелей."
          onChange={(v) => onChange({ wall: { sink: v } })}
        />
        <ParamNumber
          label="Угол складки (°)" value={params.wall.creaseAngle}
          hint="Изломы контура мягче порога сглаживаются, острее — остаются чёткими."
          onChange={(v) => onChange({ wall: { creaseAngle: v } })}
        />
      </ParamSection>

      <ParamSection title="Башни на стыках тайлов">
        <ParamNumber
          label="Радиус" value={params.tower.radius}
          onChange={(v) => onChange({ tower: { radius: v } })}
        />
        <ParamNumber
          label="Высота" value={params.tower.height}
          onChange={(v) => onChange({ tower: { height: v } })}
        />
        <ParamNumber
          label="Граней цилиндра" value={params.tower.segments}
          onChange={(v) => onChange({ tower: { segments: v } })}
        />
      </ParamSection>

      <ParamSection title="Ворота">
        <ParamNumber
          label="Ширина проёма" value={params.gate.archWidth}
          onChange={(v) => onChange({ gate: { archWidth: v } })}
        />
        <ParamNumber
          label="Высота проёма" value={params.gate.archHeight}
          hint="Полная высота: прямые стенки и полукруглый свод."
          onChange={(v) => onChange({ gate: { archHeight: v } })}
        />
        <ParamNumber
          label="Высота ворот" value={params.gate.height}
          onChange={(v) => onChange({ gate: { height: v } })}
        />
        <ParamNumber
          label="Длина между башнями" value={params.gate.width}
          hint="Расстояние между осями боковых башен. Не меньше проёма + двух радиусов башни: меньше не даст."
          onChange={(v) => onChange({ gate: { width: v } })}
        />
        <ParamNumber
          label="Толще стены на" value={params.gate.extraDepth}
          onChange={(v) => onChange({ gate: { extraDepth: v } })}
        />
        <ParamNumber
          label="Боковые башни: радиус" value={params.gate.towerRadius}
          onChange={(v) => onChange({ gate: { towerRadius: v } })}
        />
        <ParamNumber
          label="Боковые башни: высота" value={params.gate.towerHeight}
          onChange={(v) => onChange({ gate: { towerHeight: v } })}
        />
        <ParamNumber
          label="Граней свода" value={params.gate.archSegments}
          onChange={(v) => onChange({ gate: { archSegments: v } })}
        />
      </ParamSection>

      <ParamSection title="Зубцы (мерлоны)">
        <ParamCheckbox
          label="Зубцы на стенах, башнях и воротах" checked={params.merlon.enabled}
          onChange={(v) => onChange({ merlon: { enabled: v } })}
        />
        <ParamNumber
          label="Ширина зубца" value={params.merlon.width} disabled={!params.merlon.enabled}
          onChange={(v) => onChange({ merlon: { width: v } })}
        />
        <ParamNumber
          label="Просвет" value={params.merlon.gap} disabled={!params.merlon.enabled}
          hint="Желаемый; реальный подгоняется, чтобы зубцы ровно ложились на участок стены."
          onChange={(v) => onChange({ merlon: { gap: v } })}
        />
        <ParamNumber
          label="Высота зубца" value={params.merlon.height} disabled={!params.merlon.enabled}
          onChange={(v) => onChange({ merlon: { height: v } })}
        />
        <ParamNumber
          label="Толщина (доля стены)" value={params.merlon.depth} disabled={!params.merlon.enabled}
          onChange={(v) => onChange({ merlon: { depth: v } })}
        />
      </ParamSection>

      <div><ResetButton onClick={onReset} label="↺ Сбросить стены" /></div>
    </div>
  );
});
WallControls.displayName = 'WallControls';
