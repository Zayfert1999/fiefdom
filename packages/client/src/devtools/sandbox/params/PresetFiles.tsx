// Общая панель импорта, экспорта и записи двух пресетов Geometry Lab.
import { useState } from 'react';
import { parseRenderParams, RENDER_PARAMS_FILE, RENDER_PARAMS_ROUTE, serializeRenderParams,
  type RenderParams } from '@/renderer3d/config/renderParams';
import { serializeGeometryParams } from '@/geometry/config/geometryParams';
import { GEOMETRY_PARAMS_FILE } from '@/geometry/config/loadedGeometryParams';
import type { SandboxParamsApi } from '../state/useSandboxParams';
import type { usePreset } from '../state/usePreset';
import { importGeometryPreset } from './importGeometryPreset';
import { ParamGroup } from './ParamGroup';
import { SandboxParamsBar } from './SandboxParamsBar';
import styles from '../workspace.module.css';

export function PresetFiles({ geometry, render }: {
  geometry: SandboxParamsApi;
  render: ReturnType<typeof usePreset<RenderParams>>;
}) {
  const [preset, setPreset] = useState<'geometry' | 'render'>('geometry');
  const { dirty } = geometry;
  const renderDirty = render.dirty;
  const presetDirty = preset === 'geometry' ? dirty : renderDirty;
  return (
    <ParamGroup
      id="file"
      title="Файлы параметров"
      meta={presetDirty ? 'не сохранено' : 'сохранено'}
      changed={dirty || renderDirty}
      defaultOpen
    >
      <div role="group" aria-label="Файл параметров" className={styles.presetPicker}>
        <button type="button" aria-pressed={preset === 'geometry'} onClick={() => setPreset('geometry')}>
          Геометрия{dirty && <span aria-label="есть изменения"> •</span>}
        </button>
        <button type="button" aria-pressed={preset === 'render'} onClick={() => setPreset('render')}>
          Рендер{renderDirty && <span aria-label="есть изменения"> •</span>}
        </button>
      </div>
      {preset === 'geometry' ? <SandboxParamsBar
        key="geometry"
        filePath={GEOMETRY_PARAMS_FILE}
        route="__geometry-params"
        parse={importGeometryPreset}
        serialize={serializeGeometryParams}
        params={geometry.params}
        dirty={dirty}
        fileWarnings={[]}
        onSaved={geometry.onSaved}
        onLoad={geometry.onLoad}
        onRevert={geometry.onRevert}
        onResetDefaults={geometry.onResetDefaults}
      /> : <SandboxParamsBar
        key="render"
        filePath={RENDER_PARAMS_FILE}
        route={RENDER_PARAMS_ROUTE}
        parse={parseRenderParams}
        serialize={serializeRenderParams}
        params={render.params}
        dirty={renderDirty}
        fileWarnings={[]}
        onSaved={render.onSaved}
        onLoad={render.onLoad}
        onRevert={render.onRevert}
        onResetDefaults={render.onResetDefaults}
      />}
    </ParamGroup>
  );
}
