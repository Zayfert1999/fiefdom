// 🎛 ЛЕВАЯ ПАНЕЛЬ ПАРАМЕТРОВ
// Сворачиваемые блоки для геометрии, природных пропсов и слоёв доски.
// Панель отображает параметры и зовёт `actions` из useSandboxParams.
import { parseRenderParams, RENDER_PARAMS, RENDER_PARAMS_FILE, RENDER_PARAMS_ROUTE, serializeRenderParams,
  type RenderParams } from '@/renderer3d/config/renderParams';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { generateGameSeed } from '@fiefdom/shared/prng/seedRandom';
import { PAINTERLY_PALETTE } from '@/theme/renderPalette';
import { importGeometryPreset } from './importGeometryPreset';
import { serializeGeometryParams, type GeometryParams } from '@/geometry/config/geometryParams';
import { GEOMETRY_PARAMS_FILE } from '@/geometry/config/loadedGeometryParams';
import type { SandboxParamsActions } from '../state/useSandboxParams';
import type { TileDefinition } from '@fiefdom/shared/game/types';
import type { SandboxTileInstance } from '../types';
import { ParamCategory, ParamGroup, collapseAllParamGroups, paramsDiffer } from './ParamGroup';
import { SandboxParamsBar } from './SandboxParamsBar';
import styles from '../workspace.module.css';
import { CityDepthControls } from './controls/CityDepthControls';
import { CurbControls } from './controls/RoadControls';
import {
  MeshControls,
  MonasteryControls,
  NoiseByTypeControls,
  NoiseControls,
  ParamCheckbox,
  ParamNumber,
  JunctionControls,
  ShapeControls,
  SpotControls,
  TerrainControls,
  TessellationControls,
  TileSeedControls,
  TownControls,
  WallControls,
} from './controls';

export const categories = [
  ['all', 'Все'], ['general', 'Общие'], ['road', 'Дороги'], ['city', 'Города'],
  ['terrain', 'Рельеф'], ['monastery', 'Монастыри и сады'], ['models', 'Модели'], ['render', 'Рендер'],
] as const;
export type Category = typeof categories[number][0];

interface ParamsPanelProps {
  category: Category;
  flagControls: ReactNode;
  visualControls: ReactNode;
  roadControls: ReactNode;
  params: GeometryParams;
  renderParams: RenderParams;
  savedRenderParams: RenderParams;
  onRenderSaved: (params: RenderParams) => void;
  renderDirty: boolean;
  onRender: (update: (params: RenderParams) => RenderParams) => void;
  /** Что лежит в файле сейчас (для жёлтых точек «изменено») */
  savedParams: GeometryParams;
  dirty: boolean;
  actions: SandboxParamsActions;
  tiles: readonly TileDefinition[];
  selectedTile: SandboxTileInstance | null;
  onCityDepth: (tileId: string, featureId: string, depth: number | undefined) => void;
  noiseEnabled: boolean;
  onNoiseEnabledChange: (value: boolean) => void;
  sandboxSeed: string;
  onSandboxSeedChange: (value: string) => void;
  /** Временное переопределение выбранного экземпляра. */
  seedOverride: string;
  onSeedOverrideChange: (value: string) => void;
}

export const ParamsPanel = ({
  category,
  flagControls,
  visualControls,
  roadControls,
  params,
  renderParams,
  savedRenderParams,
  onRenderSaved,
  renderDirty,
  onRender,
  savedParams,
  dirty,
  actions,
  tiles,
  selectedTile,
  onCityDepth,
  noiseEnabled,
  onNoiseEnabledChange: setNoiseEnabled,
  sandboxSeed,
  onSandboxSeedChange,
  seedOverride,
  onSeedOverrideChange: setSeedOverride,
}: ParamsPanelProps) => {
  const [preset, setPreset] = useState<'geometry' | 'render'>('geometry');
  const presetDirty = preset === 'geometry' ? dirty : renderDirty;
  const {
    patchShapes, patchNoise, patchTess, patchJunction, patchSpots, patchMesh, patchWalls, patchTown, setNoiseByType,
    resetNoise, resetTess, resetJunction, resetShapes, resetSpots, resetMesh, resetWalls, resetTown,
    handleSaved, handleLoaded, handleRevert, handleResetDefaults,
  } = actions;

  // Короткие псевдонимы для панелей
  const noiseParams = params.noise;
  const tessParams = params.tessellation;
  const junctionParams = params.junction;
  const meshParams = params.mesh;

  // Какие блоки отличаются от файла (жёлтая точка в заголовке свёрнутого блока)
  const changed = useMemo(() => {
    const meshWithoutTerrain = (m: GeometryParams['mesh']) => ({ ...m, terrain: undefined });
    const generalShapes = ({ road }: GeometryParams['shapes']) =>
      [road.width, road.cornerRadius, road.cornerTension, road.endOverlap];
    const monasterySettings = ({ shapes }: GeometryParams) => [
      shapes.monastery, shapes.road.entranceWidthRatio, shapes.road.entranceTaperLength,
    ];
    return {
      shapes: paramsDiffer(generalShapes(params.shapes), generalShapes(savedParams.shapes)),
      monastery: paramsDiffer(monasterySettings(params), monasterySettings(savedParams)),
      tessellation: paramsDiffer(params.tessellation, savedParams.tessellation),
      junction: paramsDiffer(params.junction, savedParams.junction) || paramsDiffer(params.junctionProps, savedParams.junctionProps),
      spots: paramsDiffer(params.spots, savedParams.spots),
      noise: paramsDiffer(
        [params.noise, params.noiseByType.city, params.noiseByType.road],
        [savedParams.noise, savedParams.noiseByType.city, savedParams.noiseByType.road]
      ),
      mesh: paramsDiffer(meshWithoutTerrain(params.mesh), meshWithoutTerrain(savedParams.mesh)),
      terrain: paramsDiffer(params.mesh.terrain, savedParams.mesh.terrain),
      walls: paramsDiffer(params.walls, savedParams.walls),
      town: paramsDiffer(params.town, savedParams.town),
    };
  }, [params, savedParams]);

  const city = renderParams.effects.completion.city;
  const changeCity = (patch: Partial<typeof city>) => onRender(current => ({
    ...current,
    effects: { ...current.effects, completion: { ...current.effects.completion, city: { ...current.effects.completion.city, ...patch } } },
  }));

  // 📌 НАСТРОЙКИ ВЫБРАННОГО ТАЙЛА
  const handleRandomSeed = useCallback(() => {
    setSeedOverride(generateGameSeed().slice(0, 8));
  }, [setSeedOverride]);

  // 📊 СТАТИСТИКА
  const geometryStats = useMemo(() => {
    // Геометрии в данных нет: форма всегда строится из портов (см. generators/index.ts)
    const byType: Record<string, number> = {};
    let features = 0;
    for (const tile of tiles) {
      for (const feat of tile.features) {
        byType[feat.type] = (byType[feat.type] ?? 0) + 1;
        features++;
      }
    }
    return { tiles: tiles.length, features, byType };
  }, [tiles]);

  const profile = category === "city" || category === "road" ? category : undefined;
  const show = (...ids: Category[]) => category === 'all' || ids.includes(category);
  return (
    <div style={{ flexShrink: 0, overflowY: 'auto', paddingRight: 8, borderRight: '1px solid rgba(255,255,255,0.08)', display: 'flex', flexDirection: 'column', gap: 6 }}>
      {/* Шапка панели */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span style={{ color: '#fff', fontSize: 13, fontWeight: 700 }}>🎛 Параметры</span>
        <button
          type="button"
          onClick={collapseAllParamGroups}
          title="Свернуть все блоки параметров"
          style={{ background: 'var(--ui-background)', color: 'var(--ui-text)', border: '1px solid var(--ui-border)', borderRadius: 4, padding: '2px 8px', fontSize: 11, cursor: 'pointer' }}
        >
          ⊟ Свернуть всё
        </button>
      </div>

      {/* 💾 Файл параметров */}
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
          params={params}
          dirty={dirty}
          fileWarnings={[]}
          onSaved={handleSaved}
          onLoad={handleLoaded}
          onRevert={handleRevert}
          onResetDefaults={handleResetDefaults}
        /> : <SandboxParamsBar
          key="render"
          filePath={RENDER_PARAMS_FILE}
          route={RENDER_PARAMS_ROUTE}
          parse={parseRenderParams}
          serialize={serializeRenderParams}
          params={renderParams}
          dirty={renderDirty}
          fileWarnings={[]}
          onSaved={onRenderSaved}
          onLoad={next => onRender(() => next)}
          onRevert={() => onRender(() => savedRenderParams)}
          onResetDefaults={() => onRender(() => RENDER_PARAMS)}
        />}
      </ParamGroup>
      {show('models') && flagControls}
      {show('render') && visualControls}
      {show('models') && <ParamCheckbox label="Природные пропсы" checked={params.nature.enabled} onChange={actions.setNatureEnabled} />}
      {show('road') && <>
      <CurbControls curbs={params.roadCurbs} bollards={params.roadBollards} saved={savedParams}
        onCurbs={actions.patchRoadCurbs} onBollards={actions.patchRoadBollards} />
      {roadControls}
      </>}

      {/* ======================================== */}
      {/* ГЕОМЕТРИЯ ТАЙЛА: до шума */}
      {/* ======================================== */}
      {show('general', 'road', 'city', 'monastery') && (<ParamCategory title="Геометрия тайла">
        {show('road') && (<ParamGroup id="shapes" title="🏗 Формы" changed={changed.shapes}>
          <ShapeControls params={params.shapes} onChange={patchShapes} onReset={() => resetShapes('general')} />
        </ParamGroup>)}

        {show('city') && <ParamGroup id="city-depth" title="Базовая форма города">
          {selectedTile ? <CityDepthControls key={selectedTile.id} tile={selectedTile}
            catalogTile={tiles.find(tile => tile.id === selectedTile.id)} onChange={onCityDepth} />
            : <p>Выберите тайл.</p>}
        </ParamGroup>}

        {show('monastery') && <ParamGroup id="garden" title="Сады" changed={paramsDiffer(params.garden, savedParams.garden)}>
          <ParamNumber label="Масштаб сада" value={params.garden.scale} hint="От 0.3 до 1 относительно стороны тайла."
            onChange={scale => actions.patchGarden({ scale })} />
          <ParamNumber label="Высота основания сада, %" value={params.garden.groundLevel * 100}
            onChange={value => actions.patchGarden({ groundLevel: value / 100 })} />
          <ParamNumber label="Выравнивание рельефа сада, %" value={params.garden.flattenStrength * 100}
            onChange={value => actions.patchGarden({ flattenStrength: value / 100 })} />
          <ParamNumber label="Затухание выравнивания сада" value={params.garden.flattenFade}
            onChange={flattenFade => actions.patchGarden({ flattenFade })} />
          <button type="button" onClick={actions.resetGarden}>Сбросить настройки сада</button>
        </ParamGroup>}

        {show('monastery') && (<ParamGroup id="monastery" title="Монастырь" changed={changed.monastery}>
          <MonasteryControls params={params.shapes} onChange={patchShapes} onReset={() => resetShapes('monastery')} />
        </ParamGroup>)}

        {show('general', 'road', 'city') && (<ParamGroup id="tessellation" title="📐 Тесселяция" changed={changed.tessellation}>
          <TessellationControls category={profile ?? (category === "all" ? "all" : "general")} params={tessParams} onChange={patchTess} onReset={resetTess} />
        </ParamGroup>)}

        {show('road') && (<ParamGroup id="junction" title="Перекрёстки" changed={changed.junction}>
          <ParamCheckbox label="Модели перекрёстков" checked={params.junctionProps.enabled}
            onChange={enabled => actions.patchJunctionProps({ enabled })} />
          <ParamNumber label="Диаметр колодца / ширина дороги" value={params.junctionProps.wellSizeRatio} onChange={wellSizeRatio => actions.patchJunctionProps({ wellSizeRatio })} />
          <ParamNumber label="Размах указателя / ширина дороги" value={params.junctionProps.signpostSizeRatio} onChange={signpostSizeRatio => actions.patchJunctionProps({ signpostSizeRatio })} />
          <JunctionControls params={junctionParams} onChange={patchJunction} onReset={resetJunction} />
        </ParamGroup>)}

        {show('general') && (<ParamGroup id="spots" title="📍 Споты миплов" changed={changed.spots}>
          <SpotControls params={params.spots} onChange={patchSpots} onReset={resetSpots} />
        </ParamGroup>)}
      </ParamCategory>)}

      {/* ======================================== */}
      {/* ШУМ */}
      {/* ======================================== */}
      {show('general', 'road', 'city') && (<ParamCategory title="Шум">
        <ParamGroup
          id="noise"
          title="🌊 Шум Перлина"
          meta={noiseEnabled ? 'вкл' : 'выкл'}
          changed={changed.noise}
        >
          <ParamCheckbox
            label="Включить шум (органическая неровность)"
            checked={noiseEnabled}
            onChange={setNoiseEnabled}
          />

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--ui-text-muted)', fontSize: 13, opacity: noiseEnabled ? 1 : 0.4 }}>
            <span style={{ minWidth: 90 }}>Общее зерно</span>
            <input
              type="text" value={sandboxSeed} onChange={(e) => onSandboxSeedChange(e.target.value)}
              placeholder="sandbox" disabled={!noiseEnabled}
              style={{ flex: 1, minWidth: 0, background: 'var(--ui-background)', color: 'var(--ui-text)', border: '1px solid var(--ui-border)', borderRadius: 4, padding: '4px 6px' }}
            />
          </label>

          <NoiseControls
            params={noiseParams}
            onChange={patchNoise}
            onReset={resetNoise}
            disabled={!noiseEnabled}
          />

          {category !== "general" && <NoiseByTypeControls category={profile ?? "all"}
            byType={params.noiseByType}
            onChange={setNoiseByType}
            disabled={!noiseEnabled}
          />}
        </ParamGroup>

        {show("general") && selectedTile && (
          <ParamGroup
            id="tile-seed"
            title={`Зерно тайла ${selectedTile.id}#${selectedTile.instanceIndex}`}
          >
            <TileSeedControls
              originalSeed={selectedTile.geometrySeed}
              onReset={() => setSeedOverride('')}
              previewSeed={seedOverride}
              onPreviewSeedChange={setSeedOverride}
              onRandomize={handleRandomSeed}
            />
          </ParamGroup>
        )}
      </ParamCategory>)}

      {/* ======================================== */}
      {/* 3D */}
      {/* ======================================== */}
      {show('city', 'terrain', 'render') && (<ParamCategory title="3D">
        {show('render') && (<div style={{ fontSize: 11, color: 'var(--ui-text-muted)' }}>
          Палитра Painterly
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 10px', marginTop: 4 }}>
            {[
              ['Поля', PAINTERLY_PALETTE.grass],
              ['Город', PAINTERLY_PALETTE.cityEarth],
              ['Грунтовая дорога', PAINTERLY_PALETTE.roadUnfinished],
              ['Благоустроенная дорога', PAINTERLY_PALETTE.roadCompleted],
              ['Камень', PAINTERLY_PALETTE.stone],
              ['Фасады', PAINTERLY_PALETTE.houseWall],
              ['Крыши', PAINTERLY_PALETTE.roof],
            ].map(([label, color]) => (
              <span key={label} title={color} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <span aria-hidden="true" style={{ width: 10, height: 10, borderRadius: 2, background: color }} />
                {label}
              </span>
            ))}
          </div>
        </div>)}
        {show('render') && (<ParamGroup id="mesh" title="🧱 Меш" changed={changed.mesh}>
          <MeshControls params={meshParams} onChange={patchMesh} onReset={resetMesh} />
        </ParamGroup>)}

        {show('terrain') && (<ParamGroup
          id="terrain"
          title="⛰️ Рельеф полей"
          meta={meshParams.terrain.enabled ? 'вкл' : 'выкл'}
          changed={changed.terrain}
        >
          <TerrainControls params={meshParams.terrain} onChange={(terrain) => patchMesh({ terrain })} />
        </ParamGroup>)}

        {show('city') && (<ParamGroup
          id="walls"
          title="🏰 Городские стены"
          meta={params.walls.enabled ? 'вкл' : 'выкл'}
          changed={changed.walls}
        >
          <div style={{ fontSize: 10.5, color: 'var(--ui-text-muted)', lineHeight: 1.3 }}>
            Смотреть: вкладка «3D доска». Кнопка «🏰 Найти доску с городом» подберёт доску с замкнутым городом.
          </div>
          <WallControls params={params.walls} riseFraction={city.walls.riseFraction}
            onRiseFraction={riseFraction => changeCity({ walls: { riseFraction } })}
            onChange={patchWalls} onReset={resetWalls} />
        </ParamGroup>)}

        {show('city') && (<ParamGroup
          id="town"
          title="🏘 Застройка городов"
          meta={params.town.enabled ? 'вкл' : 'выкл'}
          changed={changed.town}
        >
          <div style={{ fontSize: 10.5, color: 'var(--ui-text-muted)', lineHeight: 1.3 }}>
            Площадь, улицы и дома внутри замкнутых городов. Смотреть: вкладка «3D доска».
          </div>
          <TownControls params={params.town} animation={city.town} onAnimation={patch => changeCity({ town: { ...city.town, ...patch } })}
            roadStyle={renderParams.materials.townRoads} onRoadStyle={patch => onRender(current => ({
              ...current, materials: { ...current.materials, townRoads: { ...current.materials.townRoads, ...patch } },
            }))} onChange={patchTown} onReset={resetTown} />
        </ParamGroup>)}
      </ParamCategory>)}

      {/* 📊 СТАТИСТИКА */}
      {show('general') && (<ParamCategory title="Данные">
        <ParamGroup id="stats" title="📊 Статистика">
          <div style={{ fontSize: 12, color: 'var(--ui-text-muted)' }}>
            <p style={{ margin: '4px 0' }}>🧩 Тайлов в данных: {geometryStats.tiles}</p>
            <p style={{ margin: '4px 0' }}>📐 Фич: {geometryStats.features}</p>
            <p style={{ margin: '4px 0' }}>
              {Object.entries(geometryStats.byType).map(([type, count]) => `${type}: ${count}`).join(' · ')}
            </p>
          </div>
        </ParamGroup>
      </ParamCategory>)}
    </div>
  );
};
