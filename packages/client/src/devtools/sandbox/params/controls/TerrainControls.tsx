// packages/client/src/devtools/sandbox/params/controls/TerrainControls.tsx
// ============================================
// ⛰️ ПАНЕЛЬ РЕЛЬЕФА ПОЛЕЙ (песочница геометрии)
// ============================================
// Подключается в ParamsPanel отдельным блоком <ParamGroup title="⛰️ Рельеф полей">;
// заголовок и рамку рисует ParamGroup.
// ============================================
import { GEOMETRY_PARAMS } from '@/geometry/config/loadedGeometryParams';
import { memo } from 'react';
import { type TerrainParams } from '@/geometry/terrain/terrain';
import { ParamCheckbox, ParamNumber } from './base';
import { ParamSection } from '../ParamGroup';

interface TerrainControlsProps {
  params: TerrainParams;
  /** Всегда полный набор параметров рельефа */
  onChange: (next: TerrainParams) => void;
}

export const TerrainControls = memo(({ params, onChange }: TerrainControlsProps) => {
  const patch = (part: Partial<TerrainParams>): void => onChange({ ...params, ...part });
  const off = !params.enabled;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <ParamCheckbox
        label="Объёмные поля"
        checked={params.enabled}
        hint="Выключено — поля плоские. Включено — поля соседних тайлов сшиваются в общий меш региона, высота — мировой шум. Дороги, площади и города рельефа не получают."
        onChange={(enabled) => patch({ enabled })}
      />

      <ParamSection title="Форма">
        <div>
          <div style={{ fontSize: 11, color: '#aaa', marginBottom: 2 }}>Seed ландшафта (один на доску)</div>
          <input
            type="text"
            value={params.seed}
            disabled={off}
            onChange={(event) => patch({ seed: event.target.value })}
            style={{ width: '100%', boxSizing: 'border-box', background: '#111827', color: '#e5e7eb', border: '1px solid #374151', borderRadius: 4, padding: '4px 6px', fontSize: 12 }}
          />
        </div>
        <ParamNumber
          label="Амплитуда (юниты)" value={params.amplitude} disabled={off}
          hint="Максимальный подъём поля над плоским уровнем. Поле никогда не опускается ниже него."
          onChange={(amplitude) => patch({ amplitude })}
        />
        <ParamNumber
          label="Контраст" value={params.contrast} disabled={off}
          hint="Больше 1 — широкие низины и острые вершины, меньше 1 — плато."
          onChange={(contrast) => patch({ contrast })}
        />
        <ParamNumber
          label="Частота шума" value={params.frequency} disabled={off}
          hint="0.03 ≈ три холма на тайл."
          onChange={(frequency) => patch({ frequency })}
        />
        <ParamNumber
          label="Октавы" value={params.octaves} disabled={off}
          onChange={(octaves) => patch({ octaves })}
        />
        <ParamNumber
          label="Lacunarity" value={params.lacunarity} disabled={off}
          onChange={(lacunarity) => patch({ lacunarity })}
        />
        <ParamNumber
          label="Gain" value={params.gain} disabled={off}
          onChange={(gain) => patch({ gain })}
        />
      </ParamSection>

      <ParamSection title="Дороги и города">
        <ParamNumber
          label="Затухание у дорог и городов" value={params.featureFade} disabled={off}
          hint="Рельеф сходит к плоскому уровню у краёв дорог, площадей и городов. 0 — поле обрывается стеной."
          onChange={(featureFade) => patch({ featureFade })}
        />
      </ParamSection>

      <ParamSection title="Детализация" defaultOpen={false}>
        <ParamNumber
          label="Шаг сетки (юниты)" value={params.gridStep} disabled={off}
          hint="Длина ребра треугольников на верхе поля (сетка ровная, ≈ этому шагу). Меньше — гладче рельеф, но больше треугольников."
          onChange={(gridStep) => patch({ gridStep })}
        />
        <ParamNumber
          label="Лимит вершин на полигон" value={params.maxVertices} disabled={off}
          onChange={(maxVertices) => patch({ maxVertices })}
        />
      </ParamSection>

      <div>
        <button
          type="button"
          onClick={() => onChange({ ...GEOMETRY_PARAMS.mesh.terrain })}
          style={{ background: '#111827', color: '#e5e7eb', border: '1px solid #374151', borderRadius: 4, padding: '4px 8px', fontSize: 12, cursor: 'pointer' }}
        >
          ↺ Сбросить рельеф
        </button>
      </div>
    </div>
  );
});
TerrainControls.displayName = 'TerrainControls';
