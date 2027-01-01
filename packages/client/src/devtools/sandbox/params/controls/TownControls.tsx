/** Контролы застройки, улиц и домов в песочнице. */
import type { RenderParams, TownAnimationParams } from '@/renderer3d/config/renderParams';
import { memo } from 'react';
import { TEXT, FIELD_BG, FIELD_BORDER, ParamNumber, ParamCheckbox, ResetButton } from './base';
import { ParamGroup, ParamSection } from '../ParamGroup';
import { type TownParams } from '@/geometry/city/town/townParams';

// 🏘 ЗАСТРОЙКА ГОРОДОВ

import type { TownParamsPatch } from '../../state/useSandboxParams';

interface TownControlsProps {
  params: TownParams;
  onChange: (patch: TownParamsPatch) => void;
  onReset: () => void;
}

/** Параметры застройки не пересобирают тайлы: смотреть результат — во вкладке «3D доска» */
export const TownControls = memo(({ params, onChange, onReset }: TownControlsProps) => {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <ParamCheckbox
        label="Строить застройку" checked={params.enabled}
        hint="Площадь, улицы и дома получают только завершённые (замкнутые) города. Результат — во вкладке «3D доска»."
        onChange={(v) => onChange({ enabled: v })}
      />
      <label
        style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, fontSize: 12, color: TEXT }}
        title="Добавка к seed города: другая раскладка при том же составе города. Пусто — по умолчанию."
      >
        <span>Seed</span>
        <span style={{ display: 'flex', gap: 4 }}>
          <input
            type="text" value={params.seed} maxLength={64}
            onChange={(e) => onChange({ seed: e.target.value })}
            style={{ width: 96, fontSize: 12, color: TEXT, background: FIELD_BG, border: FIELD_BORDER, padding: '2px 4px' }}
          />
          <button
            type="button" title="Другая раскладка"
            onClick={() => onChange({ seed: Math.random().toString(36).slice(2, 8) })}
            style={{ fontSize: 12, color: TEXT, background: FIELD_BG, border: FIELD_BORDER, cursor: 'pointer' }}
          >
            🎲
          </button>
        </span>
      </label>
      <ParamNumber
        label="Отступ от контура" value={params.edgeInset}
        hint="Застройка не подходит к контуру ближе этого: стена с башнями не должна упираться в дома."
        onChange={(v) => onChange({ edgeInset: v })}
      />

      <ParamSection title="Главная площадь">
        <ParamNumber
          label="Порог: города без площади (площадей тайла)" value={params.square.minCityArea}
          hint="Город меньше этой площади (1 = площадь одного тайла) — совсем маленький: главной площади в нём нет, улицы сходятся к центру (polylabel). 0 — площадь везде, где поместится."
          onChange={(v) => onChange({ square: { minCityArea: v } })}
        />
        <ParamNumber
          label="Полный размер с города (площадей тайла)" value={params.square.fullSizeArea}
          hint="От порога радиус площади растёт вместе с городом (по корню из площади) и достигает максимума при этом размере."
          onChange={(v) => onChange({ square: { fullSizeArea: v } })}
        />
        <ParamNumber
          label="Радиус у порога" value={params.square.minRadius}
          hint="Радиус площади в городе размером ровно с порог."
          onChange={(v) => onChange({ square: { minRadius: v } })}
        />
        <ParamNumber
          label="Максимальный радиус" value={params.square.maxRadius}
          hint="Реальный радиус ещё ограничен свободным местом вокруг центра: в тесном городе площади может не быть. Центр — полюс недоступности (polylabel)."
          onChange={(v) => onChange({ square: { maxRadius: v } })}
        />
        <ParamNumber
          label="Подъезд к площади (доля радиуса)" value={params.square.approachRatio}
          hint="Площадь — место назначения: каждая главная дорога входит на неё радиальным прямым отрезком этой длины. Вокруг площади сеть улиц обрезается по кольцу «радиус + подъезд»."
          onChange={(v) => onChange({ square: { approachRatio: v } })}
        />
        <ParamNumber
          label="Подъезд не короче" value={params.square.approachMin}
          onChange={(v) => onChange({ square: { approachMin: v } })}
        />
        <ParamNumber
          label="Подъезд не длиннее" value={params.square.approachMax}
          onChange={(v) => onChange({ square: { approachMax: v } })}
        />
        <ParamNumber
          label="Проход вокруг площади" value={params.square.passWidth}
          hint="Минимальная ширина прохода между площадью (с подъездом) и границей застройки. В узком месте города площадь уменьшается, а если совсем не помещается — не строится, чтобы не отрезать часть кварталов."
          onChange={(v) => onChange({ square: { passWidth: v } })}
        />
        <ParamNumber
          label="Зазор до домов" value={params.square.gap}
          onChange={(v) => onChange({ square: { gap: v } })}
        />
      </ParamSection>

      <ParamSection title="Улицы (Вороной + Лаплас)">
        <ParamNumber
          label="Размер квартала" value={params.streets.blockSize}
          hint="Расстояние между узлами сети. Меньше — гуще улицы. Число улиц растёт с площадью города."
          onChange={(v) => onChange({ streets: { blockSize: v } })}
        />
        <ParamNumber
          label="Доля второстепенных улиц" value={params.streets.keepFraction}
          hint="Доля дополнительных рёбер Вороного поверх связующего остова. Большая доля даёт больше замкнутых кварталов."
          onChange={(v) => onChange({ streets: { keepFraction: v } })}
        />
        <ParamNumber
          label="Сглаживание главных дорог" value={params.streets.mainSmoothing}
          hint="Итерации Лапласа на маршруте от выхода из арки до подхода к площади."
          onChange={(v) => onChange({ streets: { mainSmoothing: v } })}
        />
        <ParamNumber
          label="Прямой участок от арки" value={params.streets.archRun}
          hint="Главная дорога выходит из арки прямо, перпендикулярно стене, на это расстояние: сглаживание до него не дотрагивается. Дальше дорога сглаживается свободно, в том числе в зоне отступа у стены."
          onChange={(v) => onChange({ streets: { archRun: v } })}
        />
        <ParamNumber
          label="Вторичные лучи к площади (не больше)" value={params.streets.maxRays}
          hint="Сколько вторичных улиц присоединяется к площади радиальными подъездами. В городе без ворот допускается как минимум два подхода."
          onChange={(v) => onChange({ streets: { maxRays: v } })}
        />
        <ParamNumber
          label="Разведение лучей (°)" value={params.streets.raySep}
          hint="Минимальный угол между вторичными лучами и въездами."
          onChange={(v) => onChange({ streets: { raySep: v } })}
        />
        <ParamNumber
          label="Сглаживание вторичных улиц" value={params.streets.sideSmoothing}
          hint="Итерации Лапласа для второстепенных улиц. Идёт после главных: концы на главных дорогах уже не двигаются."
          onChange={(v) => onChange({ streets: { sideSmoothing: v } })}
        />
        <ParamNumber
          label="Изгиб улиц" value={params.streets.wobble}
          hint="Случайный изгиб до сглаживания: убирает слишком прямые участки."
          onChange={(v) => onChange({ streets: { wobble: v } })}
        />
        <ParamNumber
          label="Ширина главных" value={params.streets.mainWidth}
          onChange={(v) => onChange({ streets: { mainWidth: v } })}
        />
        <ParamNumber
          label="Ширина второстепенных" value={params.streets.sideWidth}
          onChange={(v) => onChange({ streets: { sideWidth: v } })}
        />
        <ParamNumber
          label="Минимальный тупик у стены" value={params.streets.minLength}
          hint="Короткие улицы, упирающиеся в стену, удаляются."
          onChange={(v) => onChange({ streets: { minLength: v } })}
        />
      </ParamSection>

      <ParamSection title="Дома">
        <ParamNumber
          label="Заполнение" value={params.houses.fill}
          hint="Вероятность поставить дом в свободный слот вдоль улицы."
          onChange={(v) => onChange({ houses: { fill: v } })}
        />
        <ParamNumber
          label="Размер домов (множитель)" value={params.houses.scale}
          onChange={(v) => onChange({ houses: { scale: v } })}
        />
        <ParamCheckbox
          label="Дома вокруг площади" checked={params.houses.squareRing}
          onChange={(v) => onChange({ houses: { squareRing: v } })}
        />
        <ParamNumber
          label="Ширина от" value={params.houses.widthMin}
          onChange={(v) => onChange({ houses: { widthMin: v } })}
        />
        <ParamNumber
          label="Ширина до" value={params.houses.widthMax}
          onChange={(v) => onChange({ houses: { widthMax: v } })}
        />
        <ParamNumber
          label="Глубина от" value={params.houses.depthMin}
          onChange={(v) => onChange({ houses: { depthMin: v } })}
        />
        <ParamNumber
          label="Глубина до" value={params.houses.depthMax}
          onChange={(v) => onChange({ houses: { depthMax: v } })}
        />
        <ParamNumber
          label="Высота стен от" value={params.houses.wallHeightMin}
          onChange={(v) => onChange({ houses: { wallHeightMin: v } })}
        />
        <ParamNumber
          label="Высота стен до" value={params.houses.wallHeightMax}
          onChange={(v) => onChange({ houses: { wallHeightMax: v } })}
        />
        <ParamNumber
          label="Высота крыши от" value={params.houses.roofHeightMin}
          onChange={(v) => onChange({ houses: { roofHeightMin: v } })}
        />
        <ParamNumber
          label="Высота крыши до" value={params.houses.roofHeightMax}
          onChange={(v) => onChange({ houses: { roofHeightMax: v } })}
        />
        <ParamNumber
          label="Смещение вершины крыши" value={params.houses.apexJitter}
          hint="Доля размера дома. 0 — пирамида строго по центру; больше — крыши разнообразнее."
          onChange={(v) => onChange({ houses: { apexJitter: v } })}
        />
        <ParamNumber
          label="Свес крыши" value={params.houses.roofOverhang}
          onChange={(v) => onChange({ houses: { roofOverhang: v } })}
        />
        <ParamNumber
          label="Поворот дома (±°)" value={params.houses.yawJitter}
          onChange={(v) => onChange({ houses: { yawJitter: v } })}
        />
        <ParamNumber
          label="Отступ от улицы" value={params.houses.setback}
          onChange={(v) => onChange({ houses: { setback: v } })}
        />
        <ParamNumber
          label="Просвет между домами от" value={params.houses.gapMin}
          onChange={(v) => onChange({ houses: { gapMin: v } })}
        />
        <ParamNumber
          label="Просвет между домами до" value={params.houses.gapMax}
          onChange={(v) => onChange({ houses: { gapMax: v } })}
        />
        <ParamNumber
          label="Заглубление основания" value={params.houses.sink}
          hint="Основание уходит под поверхность города: на стыках нет щелей."
          onChange={(v) => onChange({ houses: { sink: v } })}
        />
      </ParamSection>

      <ParamSection title="Разрешение текстуры улиц (SDF)" defaultOpen={false}>
        <ParamNumber
          label="Разрешение SDF (текселей на единицу)" value={params.sdf.texelsPerUnit}
          hint="1 — компромисс: текстура города на 16 тайлов около 0.6 МБ, ошибка расстояния ~0.2 единицы. Больше — точнее, но память растёт квадратично."
          onChange={(v) => onChange({ sdf: { texelsPerUnit: v } })}
        />
        <ParamNumber
          label="Предел стороны текстуры" value={params.sdf.maxSize}
          hint="У очень больших городов тексель укрупняется, чтобы сторона текстуры не превысила предел."
          onChange={(v) => onChange({ sdf: { maxSize: v } })}
        />
      </ParamSection>

      <div><ResetButton onClick={onReset} label="↺ Сбросить застройку" /></div>
    </div>
  );
});
TownControls.displayName = 'TownControls';

export function TownStreetMaterialControls({ params: roadStyle, changed, onChange: onRoadStyle, onReset }: {
  params: RenderParams['materials']['townRoads'];
  changed: boolean;
  onChange: (patch: Partial<RenderParams['materials']['townRoads']>) => void;
  onReset: () => void;
}) {
  return <ParamGroup id="town-street-material" title="Материал городских улиц" changed={changed}>
    <ParamNumber
      label="Размытие края (единиц)" value={roadStyle.softness}
      hint="Ширина мягкого края дорог при близком взгляде; вдалеке край всегда сглаживается по пикселям."
      onChange={(v) => onRoadStyle({ softness: v })}
    />
    <ParamNumber
      label="Высота покрытия над городом" value={roadStyle.lift}
      hint="Плейн дорог чуть выше поверхности города: ниже — мерцание, выше — дороги «парят» над землёй."
      onChange={(v) => onRoadStyle({ lift: v })}
    />
    <ResetButton onClick={onReset} label="↺ Сбросить материал улиц" />
  </ParamGroup>;
}

export function CityAppearanceControls({ riseFraction, onRiseFraction, animation, onAnimation, changed, onReset }: {
  riseFraction: number;
  onRiseFraction: (value: number) => void;
  animation: TownAnimationParams;
  onAnimation: (patch: Partial<TownAnimationParams>) => void;
  changed: boolean;
  onReset: () => void;
}) {
  return <ParamGroup id="city-appearance" title="Появление стен и застройки" changed={changed}>
    <ParamNumber
      label="Рост стен (доля анимации)" value={riseFraction}
      hint="За какую часть анимации завершения региона стены вырастают на полную высоту."
      onChange={onRiseFraction}
    />
    <ParamNumber
      label="Рост домов (доля анимации)" value={animation.riseFraction}
      hint="За какую часть анимации завершения региона дома вырастают на полную высоту."
      onChange={(v) => onAnimation({ riseFraction: v })}
    />
    <ParamNumber
      label="Начало роста домов (доля анимации)" value={animation.startDelay}
      hint="Через какую долю анимации региона начинают расти дома: стены уже поднимаются."
      onChange={(v) => onAnimation({ startDelay: v })}
    />
    <ParamNumber
      label="Волна от площади" value={animation.stagger}
      hint="0 — все дома растут разом, как стены. Больше — дома встают по очереди от площади к краям."
      onChange={(v) => onAnimation({ stagger: v })}
    />
    <ParamNumber
      label="Частей роста" value={animation.buckets}
      hint="На сколько ступеней разбита волна (отдельный меш на каждую). Больше — плавнее, но дороже."
      onChange={(v) => onAnimation({ buckets: v })}
    />
    <ResetButton onClick={onReset} label="↺ Сбросить анимацию города" />
  </ParamGroup>;
}
