// Каталог групп Geometry Lab. Навигация и обзор используют один порядок категорий.
import { useMemo, type ReactNode } from 'react';
import { generateGameSeed } from '@fiefdom/shared/prng/seedRandom';
import type { TileDefinition } from '@fiefdom/shared/game/types';
import { PAINTERLY_PALETTE } from '@/theme/renderPalette';
import { RENDER_PARAMS, type RenderParams } from '@/renderer3d/config/renderParams';
import type { GeometryParams } from '@/geometry/config/geometryParams';
import { GEOMETRY_PARAMS } from '@/geometry/config/loadedGeometryParams';
import type { SandboxParamsApi } from '../state/useSandboxParams';
import { paramsDiffer } from '../state/paramsDiffer';
import type { usePreset } from '../state/usePreset';
import type { SandboxTileInstance } from '../types';
import { ParamCategory, ParamGroup, collapseAllParamGroups } from './ParamGroup';
import { PresetFiles } from './PresetFiles';
import styles from '../workspace.module.css';
import { CityDepthControls } from './controls/CityDepthControls';
import { CurbControls } from './controls/RoadControls';
import { CityAppearanceControls, TownControls, TownStreetMaterialControls } from './controls/TownControls';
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
  WallControls,
} from './controls';

const paramCategories = [
  ['general', 'Общие'], ['road', 'Дороги'], ['city', 'Города'], ['terrain', 'Рельеф'],
  ['monastery', 'Монастыри и сады'], ['models', 'Модели'], ['render', 'Рендер'],
] as const;
export const categories = [['all', 'Все'], ...paramCategories] as const;
export type Category = typeof categories[number][0];

interface ParamsPanelProps {
  category: Category;
  flagControls: ReactNode;
  visualControls: ReactNode;
  roadControls: ReactNode;
  geometry: SandboxParamsApi;
  render: ReturnType<typeof usePreset<RenderParams>>;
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

export function ParamsPanel({
  category, flagControls, visualControls, roadControls, geometry, render, tiles, selectedTile,
  onCityDepth, noiseEnabled, onNoiseEnabledChange: setNoiseEnabled, sandboxSeed,
  onSandboxSeedChange, seedOverride, onSeedOverrideChange: setSeedOverride,
}: ParamsPanelProps) {
  const { params, savedParams, actions } = geometry;
  const { params: renderParams, savedParams: savedRenderParams, update: onRender } = render;
  const { patch, reset, patchMesh, patchShapes, patchWalls, patchTown, resetJunction, resetShapes } = actions;
  const meshParams = params.mesh;
  const savedMesh = savedParams.mesh;
  const changed = <K extends keyof GeometryParams>(key: K) => paramsDiffer(params[key], savedParams[key]);
  const { entranceWidthRatio, entranceTaperLength, ...roadShape } = params.shapes.road;
  const { entranceWidthRatio: savedWidth, entranceTaperLength: savedLength, ...savedRoadShape } = savedParams.shapes.road;
  const { terrain, ...mesh } = meshParams;
  const { terrain: savedTerrain, ...savedMeshBody } = savedMesh;
  const resetMesh = () => {
    const { baseHeight, heights, wallCreaseAngle, boundaryWalls } = GEOMETRY_PARAMS.mesh;
    patchMesh({ baseHeight, heights, wallCreaseAngle, boundaryWalls });
  };

  const city = renderParams.effects.completion.city;
  const savedCity = savedRenderParams.effects.completion.city;
  const changeCity = (edit: (current: typeof city) => typeof city) => onRender(current => ({
    ...current,
    effects: { ...current.effects, completion: { ...current.effects.completion, city: edit(current.effects.completion.city) } },
  }));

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

  const tessellation = (section: 'general' | 'road' | 'city') => (
    <TessellationControls category={section} params={params.tessellation} saved={savedParams.tessellation}
      onChange={value => patch('tessellation', value)} />
  );
  const noiseProfile = (section: 'road' | 'city') => (
    <ParamGroup id={`noise-${section}`} title={section === 'road' ? 'Деформация дороги' : 'Шум городского контура'}
      changed={paramsDiffer(params.noiseByType[section], savedParams.noiseByType[section])}>
      <NoiseByTypeControls category={section} byType={params.noiseByType}
        onChange={value => patch('noiseByType', value)} disabled={!noiseEnabled} />
    </ParamGroup>
  );

  const sections: Record<Exclude<Category, 'all'>, ReactNode> = {
    general: <>
      <ParamGroup
        id="noise"
        title="Шум Перлина и общее зерно"
        meta={noiseEnabled ? 'вкл' : 'выкл'}
        changed={changed('noise')}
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
          params={params.noise}
          onChange={value => patch('noise', value)}
          onReset={() => reset('noise')}
          disabled={!noiseEnabled}
        />
      </ParamGroup>
      {selectedTile && (
        <ParamGroup
          id="tile-seed"
          title={`Зерно тайла ${selectedTile.id}#${selectedTile.instanceIndex}`}
        >
          <TileSeedControls
            originalSeed={selectedTile.geometrySeed}
            onReset={() => setSeedOverride('')}
            previewSeed={seedOverride}
            onPreviewSeedChange={setSeedOverride}
            onRandomize={() => setSeedOverride(generateGameSeed().slice(0, 8))}
          />
        </ParamGroup>
      )}
      {tessellation('general')}
      <ParamGroup id="spots" title="📍 Споты миплов" changed={changed('spots')}>
        <SpotControls params={params.spots} onChange={value => patch('spots', value)} onReset={() => reset('spots')} />
      </ParamGroup>
      <ParamGroup id="stats" title="📊 Статистика">
        <div style={{ fontSize: 12, color: 'var(--ui-text-muted)' }}>
          <p style={{ margin: '4px 0' }}>🧩 Тайлов в данных: {geometryStats.tiles}</p>
          <p style={{ margin: '4px 0' }}>📐 Фич: {geometryStats.features}</p>
          <p style={{ margin: '4px 0' }}>
            {Object.entries(geometryStats.byType).map(([type, count]) => `${type}: ${count}`).join(' · ')}
          </p>
        </div>
      </ParamGroup>
    </>,
    road: <>
      <ParamGroup id="shapes" title="Форма дорог" changed={paramsDiffer(roadShape, savedRoadShape)}>
        <ShapeControls params={params.shapes} onChange={patchShapes} onReset={() => resetShapes('road')} />
      </ParamGroup>
      {tessellation('road')}
      {noiseProfile('road')}
      <ParamGroup id="junction" title="Перекрёстки" changed={changed('junction') || changed('junctionProps')}>
        <ParamCheckbox label="Модели перекрёстков" checked={params.junctionProps.enabled}
          onChange={enabled => patch('junctionProps', { enabled })} />
        <JunctionControls params={params.junction} onChange={value => patch('junction', value)} onReset={resetJunction} />
      </ParamGroup>
      <CurbControls curbs={params.roadCurbs} bollards={params.roadBollards} saved={savedParams}
        onCurbs={value => patch('roadCurbs', value)} onBollards={value => patch('roadBollards', value)} />
      {roadControls}
    </>,
    city: <>
      <ParamGroup id="city-depth" title="Базовая форма города">
        {selectedTile ? <CityDepthControls key={selectedTile.id} tile={selectedTile}
          catalogTile={tiles.find(tile => tile.id === selectedTile.id)} onChange={onCityDepth} />
          : <p>Выберите тайл.</p>}
      </ParamGroup>
      {tessellation('city')}
      {noiseProfile('city')}
      <ParamGroup
        id="walls"
        title="🏰 Городские стены"
        meta={params.walls.enabled ? 'вкл' : 'выкл'}
        changed={changed('walls')}
      >
        <div style={{ fontSize: 10.5, color: 'var(--ui-text-muted)', lineHeight: 1.3 }}>
          Смотреть: вкладка «3D доска». Кнопка «🏰 Найти доску с городом» подберёт доску с замкнутым городом.
        </div>
        <WallControls params={params.walls} onChange={patchWalls} onReset={() => reset('walls')} />
      </ParamGroup>
      <ParamGroup
        id="town"
        title="🏘 Застройка городов"
        meta={params.town.enabled ? 'вкл' : 'выкл'}
        changed={changed('town')}
      >
        <div style={{ fontSize: 10.5, color: 'var(--ui-text-muted)', lineHeight: 1.3 }}>
          Площадь, улицы и дома внутри замкнутых городов. Смотреть: вкладка «3D доска».
        </div>
        <TownControls params={params.town} onChange={patchTown} onReset={() => reset('town')} />
      </ParamGroup>
      <TownStreetMaterialControls params={renderParams.materials.townRoads}
        changed={paramsDiffer(renderParams.materials.townRoads, savedRenderParams.materials.townRoads)}
        onChange={value => onRender(current => ({
          ...current, materials: { ...current.materials, townRoads: { ...current.materials.townRoads, ...value } },
        }))}
        onReset={() => onRender(current => ({
          ...current, materials: { ...current.materials, townRoads: RENDER_PARAMS.materials.townRoads },
        }))} />
      <CityAppearanceControls riseFraction={city.walls.riseFraction} animation={city.town}
        changed={paramsDiffer([city.walls, city.town], [savedCity.walls, savedCity.town])}
        onRiseFraction={riseFraction => changeCity(current => ({ ...current, walls: { ...current.walls, riseFraction } }))}
        onAnimation={value => changeCity(current => ({ ...current, town: { ...current.town, ...value } }))}
        onReset={() => changeCity(current => ({
          ...current, walls: RENDER_PARAMS.effects.completion.city.walls, town: RENDER_PARAMS.effects.completion.city.town,
        }))} />
    </>,
    terrain: <>
      <ParamGroup id="mesh" title="Высоты и границы тайла" changed={paramsDiffer(mesh, savedMeshBody)}>
        <MeshControls params={meshParams} onChange={patchMesh} onReset={resetMesh} />
      </ParamGroup>
      <ParamGroup
        id="terrain"
        title="⛰️ Рельеф полей"
        meta={meshParams.terrain.enabled ? 'вкл' : 'выкл'}
        changed={paramsDiffer(terrain, savedTerrain)}
      >
        <TerrainControls params={meshParams.terrain} onChange={(terrain) => patchMesh({ terrain })} />
      </ParamGroup>
    </>,
    monastery: <>
      <ParamGroup id="monastery" title="Монастырь" changed={paramsDiffer([params.shapes.monastery, entranceWidthRatio, entranceTaperLength], [savedParams.shapes.monastery, savedWidth, savedLength])}>
        <MonasteryControls params={params.shapes} onChange={patchShapes} onReset={() => resetShapes('monastery')} />
      </ParamGroup>
      <ParamGroup id="garden" title="Сады" changed={paramsDiffer(params.garden, savedParams.garden)}>
        <ParamNumber label="Масштаб сада" value={params.garden.scale} hint="От 0.3 до 1 относительно стороны тайла."
          onChange={scale => patch('garden', { scale })} />
        <ParamNumber label="Высота основания сада, %" value={params.garden.groundLevel * 100}
          onChange={value => patch('garden', { groundLevel: value / 100 })} />
        <ParamNumber label="Выравнивание рельефа сада, %" value={params.garden.flattenStrength * 100}
          onChange={value => patch('garden', { flattenStrength: value / 100 })} />
        <ParamNumber label="Затухание выравнивания сада" value={params.garden.flattenFade}
          onChange={flattenFade => patch('garden', { flattenFade })} />
        <button type="button" onClick={() => reset('garden')}>Сбросить настройки сада</button>
      </ParamGroup>
    </>,
    models: <>
      <ParamGroup id="decor" title="Размеры декора" changed={changed('decor')}>
        <ParamNumber label="Диаметр колодца (% стороны тайла)" value={params.decor.wellDiameter * 100}
          onChange={value => patch('decor', { wellDiameter: value / 100 })} />
        <ParamNumber label="Диаметр фонтана (% стороны тайла)" value={params.decor.fountainDiameter * 100}
          onChange={value => patch('decor', { fountainDiameter: value / 100 })} />
        <ParamNumber label="Размах указателя (% стороны тайла)" value={params.decor.signpostWidth * 100}
          onChange={value => patch('decor', { signpostWidth: value / 100 })} />
        <button type="button" onClick={() => reset('decor')}>Сбросить размеры декора</button>
      </ParamGroup>
      {flagControls}
      <ParamGroup id="nature" title="Природные пропсы" changed={changed('nature')}>
        <ParamCheckbox label="Природные пропсы" checked={params.nature.enabled}
          onChange={enabled => patch('nature', { enabled })} />
      </ParamGroup>
    </>,
    render: <>
      {visualControls}
      <ParamGroup id="palette" title="Палитра Painterly">
        <div style={{ fontSize: 11, color: 'var(--ui-text-muted)', display: 'flex', flexWrap: 'wrap', gap: '4px 10px', marginTop: 4 }}>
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
      </ParamGroup>
    </>,
  };

  return (
    <div className={styles.paramGroups}>
      <button type="button" className={styles.collapseParams} onClick={collapseAllParamGroups}>
        Свернуть всё
      </button>
      <PresetFiles geometry={geometry} render={render} />
      {paramCategories.filter(([id]) => category === 'all' || id === category).map(([id, title]) => (
        <ParamCategory key={id} title={title}>{sections[id]}</ParamCategory>
      ))}
    </div>
  );
}
