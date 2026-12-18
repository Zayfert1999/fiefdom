/** Настройки форм города и дороги, масштаба модели и рельефа вокруг неё. */
import { memo } from 'react';
import { MUTED, ParamNumber, ResetButton } from './base';
import { ParamSection } from '../ParamGroup';
import type {
  ShapeParams,
} from '@/geometry/index.ts';

// ============================================
// 🏗 ФОРМЫ: ГОРОД, МОНАСТЫРЬ, ДОРОГА
// ============================================

interface ShapeControlsProps {
  params: ShapeParams;
  onChange: <G extends keyof ShapeParams>(group: G, patch: Partial<ShapeParams[G]>) => void;
  onReset: () => void;
}

export const ShapeControls = memo(({ params, onChange, onReset, section }: ShapeControlsProps & { section?: "road" | "city" }) => {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ fontSize: 10.5, color: MUTED, lineHeight: 1.3 }}>
        Формы до шума: из этих параметров строятся контуры городов, монастырей и дорог.
        Диапазоны подобраны так, чтобы форма оставалась простой на любом тайле.
      </div>

      {section !== "road" && <ParamSection title="Город">
        <ParamNumber
          label="Глубина шапки / выреза" value={params.city.capDepth}
          hint="Глубина дуги, которой город «отрезан» от стороны тайла без дороги."
          onChange={(v) => onChange('city', { capDepth: v })}
        />
        <ParamNumber
          label="Глубина выреза под дорогу" value={params.city.roadArcDepth}
          hint="Глубина дуги там, где к городу подходит дорога."
          onChange={(v) => onChange('city', { roadArcDepth: v })}
        />
        <ParamNumber
          label="Изгиб диагонали" value={params.city.diagBulge}
          hint="Насколько выгнута граница города между двумя соседними сторонами. 0 — прямая."
          onChange={(v) => onChange('city', { diagBulge: v })}
        />
      </ParamSection>}

      {section !== "city" && <ParamSection title="Дорога">
        <ParamNumber
          label="Ширина" value={params.road.width}
          hint="Если ширина больше радиуса мипла × 2, мипл помещается на дороге."
          onChange={(v) => onChange('road', { width: v })}
        />
        <ParamNumber
          label="Радиус поворота" value={params.road.cornerRadius}
          hint="Радиус дуги в поворотной дороге; у краёв тайла остаются прямые хвосты длиной 50 − R. Минимум = половина ширины + 15: при меньшем радиусе внутренний край поворота самопересекается."
          onChange={(v) => onChange('road', { cornerRadius: v })}
        />
        <ParamNumber
          label="Натяжение дуги" value={params.road.cornerTension}
          hint="Вынос контрольных точек в долях радиуса. 0.55 — круговая дуга, меньше — срезанный угол, больше — раздутый."
          onChange={(v) => onChange('road', { cornerTension: v })}
        />
        <ParamNumber
          label="Заход под город" value={params.road.endOverlap}
          hint="Тупиковая дорога заходит под город перед обрезкой. Должен перекрывать амплитуду шума на их контуре, иначе у торца видна щель, а при нуле поля по бокам дороги могут слиться (аудит: field-unassigned)."
          onChange={(v) => onChange('road', { endOverlap: v })}
        />
      </ParamSection>}

      <div><ResetButton onClick={onReset} label="↺ Сбросить формы города и дороги" /></div>
    </div>
  );
});
ShapeControls.displayName = 'ShapeControls';

export const MonasteryControls = memo(({ params, onChange, onReset }: ShapeControlsProps) => {
  // Поле и ползунок работают напрямую с shapes.monastery.size, поэтому
  // после загрузки пресета редактор показывает то же число, что и JSON.
  return (
    <>
      <ParamNumber
        label="Размер модели" value={params.monastery.size}
        hint="Значение size из настроек геометрии. Вход дороги перемещается вместе с моделью."
        onChange={(size) => onChange('monastery', { size })}
      />
      <ParamNumber
        label="Высота основания, %" value={params.monastery.groundLevel * 100}
        hint="Доля амплитуды рельефа над уровнем поля."
        onChange={(v) => onChange('monastery', { groundLevel: v / 100 })}
      />
      <ParamNumber
        label="Доля ширины у входа" value={params.road.entranceWidthRatio}
        hint="0.5 — половина обычной ширины. 1 — дорога постоянной ширины."
        onChange={(v) => onChange('road', { entranceWidthRatio: v })}
      />
      <ParamNumber
        label="Длина сужения" value={params.road.entranceTaperLength}
        hint="Длина плавного перехода по оси дороги в единицах тайла."
        onChange={(v) => onChange('road', { entranceTaperLength: v })}
      />
      <ParamNumber
        label="Выравнивание рельефа, %" value={params.monastery.flattenStrength * 100}
        hint="0% сохраняет естественный рельеф. 100% выравнивает поле внутри радиуса до высоты основания."
        onChange={(v) => onChange('monastery', { flattenStrength: v / 100 })}
      />
      <ParamNumber
        label="Затухание выравнивания" value={params.monastery.flattenFade}
        hint="Расстояние перехода от выровненной зоны к исходному рельефу."
        onChange={(v) => onChange('monastery', { flattenFade: v })}
      />
      <div><ResetButton onClick={onReset} label="↺ Сбросить настройки монастыря" /></div>
    </>
  );
});
MonasteryControls.displayName = 'MonasteryControls';
