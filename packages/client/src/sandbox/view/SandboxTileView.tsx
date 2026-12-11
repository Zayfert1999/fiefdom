// packages/client/src/sandbox/view/SandboxTileView.tsx
// ============================================
// 👁️ ВЬЮ ОДНОГО ТАЙЛА В ПЕСОЧНИЦЕ
// ============================================
// Генерирует геометрию экземпляра по текущим параметрам (фичи → тесселяция + шум →
// аудит), передаёт зерно моделям независимо от шума, собирает диагностику дороги по запросу и передаёт результат в представления:
//   • TileSvgView     — 2D схема
//   • Tile3DView      — 3D меш, кладка и природные пропсы
//   • TileDiagnostics — метрики, споты, проблемы
// ============================================
import { memo, useMemo, useState } from 'react';
import { generateFeatureGeometries, processTileGeometry } from '@/geometry/index.ts';
import { getTileModel } from '@/renderer3d/tiles/tileModelRegistry';
import { auditGeometry, auditTileKey } from '@/geometry/diagnostics/geometryAudit';
import type { RoadDiagnostic } from '@/geometry/tile/roads/roadDeformation';
import type { CityDiagnostic } from '@/geometry/tile/cities/cityDeformation';
import { resolveTileParams, resolveTileSeed, type GeometryParams } from '@/geometry/config/geometryParams';
import type { TileFeature } from '@fiefdom/shared/game/types';
import type { SandboxTileInstance, TileLayers } from '../types';
import { getFeatureLayer } from './colors';
import { Tile3DView } from './Tile3DView';
import { TileDiagnostics } from './TileDiagnostics';
import { TileSvgView } from './TileSvgView';
import type { RoadPreview } from '../params/controls/RoadControls';

interface SandboxTileViewProps {
  natureParams: GeometryParams;
  tile: SandboxTileInstance;
  size: number;
  layers: TileLayers;
  // Генеративная геометрия
  seedOverride?: string;
  noiseEnabled: boolean;
  /** Все параметры геометрии (тесселяция, шум, площади, меш, настройки тайлов) */
  params: GeometryParams;
  roadPreview: RoadPreview;
}

export const SandboxTileView = memo(({
  natureParams,
  tile,
  size,
  layers,
  seedOverride,
  noiseEnabled,
  params,
  roadPreview,
}: SandboxTileViewProps) => {
  const [wireframe, setWireframe] = useState(false);
  // ============================================
  // 🔑 SEED (для шума, не для генераторов)
  // ============================================
  // Настройки шаблона применяются и к его экземплярам.
  const tileParams = useMemo(
    () => resolveTileParams(params, tile.id),
    [params, tile.id]
  );
  const seed = resolveTileSeed(tile, params, seedOverride);
  const { shapes } = params;

  // ============================================
  // 🧬 ГЕНЕРАЦИЯ ГЕОМЕТРИИ (БЕЗ seed и jitter)
  // ============================================
  const generation = useMemo(() => {
    console.log(`🧬 [Sandbox] Генерация: tile="${tile.id}"`);

    // Геометрия всегда генерируется из портов (нарисованная в данных — лишь запасная)
    // Дорога в редакторе строится по тому же якорю GLB, что и на игровой доске.
    const gen = generateFeatureGeometries(tile.features, { shapes, monasteryModel: getTileModel('monastery').metadata });

    const generatedIds = new Set(gen.geometries.keys());
    const features: TileFeature[] = tile.features.map((feature) => {
      const geometry = gen.geometries.get(feature.id);
      return geometry ? { ...feature, geometry } : feature;
    });

    if (gen.warnings.length > 0) {
      console.warn(`⚠️ [Sandbox] Предупреждения для "${tile.id}":`, gen.warnings);
    }

    return { features, warnings: gen.warnings, generatedIds };
  }, [tile, shapes]);

  // ============================================
  // 🏭 ПРОЦЕССОР С ШУМОМ ПЕРЛИНА
  // ============================================
  const { result, roadDiagnostics, cityDiagnostic } = useMemo(() => {
    console.log(`🏭 [Sandbox] Процессор: "${tile.id}", noise=${noiseEnabled}`);

    // 🌟 Все параметры приходят из панелей песочницы
    const roadDiagnostics = new Map<string, RoadDiagnostic>();
    let cityDiagnostic: CityDiagnostic | undefined;
    const result = processTileGeometry(generation.features, {
      instanceSeed: seed,
      junctionProps: params.junctionProps,
      noiseSeed: noiseEnabled ? seed : undefined,
      noise: { ...tileParams.noise, byType: tileParams.noiseByType },
      tessellation: params.tessellation,
      plaza: params.plaza,
      roadShape: shapes.road,
      monasteryShape: shapes.monastery,
      monasteryModel: getTileModel('monastery').metadata,
      onRoadDiagnostic: layers.roadDiagnostics ? (id, info) => roadDiagnostics.set(id, info) : undefined,
      onCityDiagnostic: info => { cityDiagnostic = info; },
    });
    return { result, roadDiagnostics, cityDiagnostic };
  }, [generation.features, tile.id, seed, noiseEnabled, tileParams, params.tessellation, params.plaza, params.junctionProps, shapes, layers.roadDiagnostics]);

  // ============================================
  // 🧱 ПОРЯДОК ОТРИСОВКИ
  // ============================================
  const orderedFeatures = useMemo(
    () => [...generation.features].sort(
      (a, b) => getFeatureLayer(a.type) - getFeatureLayer(b.type)
    ),
    [generation.features]
  );

  // Аудит готового результата: самопересечения, торцы дорог, поля без полигонов...
  const audit = useMemo(
    () =>
      auditGeometry({
        tileId: tile.id,
        instanceIndex: tile.instanceIndex,
        seed,
        features: generation.features,
        result,
        tessellation: params.tessellation,
        spots: params.spots,
        shieldAnchor: tileParams.shieldAnchor,
        warnings: generation.warnings,
      }),
    [tile.id, tile.instanceIndex, seed, generation.features, generation.warnings, result, params.tessellation, params.spots, tileParams.shieldAnchor]
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}>
        {/* 📐 2D SVG ВИД */}
        <div>
          <TileSvgView
            size={size}
            tile={tile}
            layers={layers}
            orderedFeatures={orderedFeatures}
            generatedIds={generation.generatedIds}
            result={result}
            audit={audit}
            meepleRadius={params.spots.meepleRadius}
            roadDiagnostics={roadDiagnostics}
          />
          {cityDiagnostic && (
            <div data-city-diagnostic style={{ color: '#e5e7eb', fontSize: 12, padding: '4px 24px' }}>
              Контур города · смещение {cityDiagnostic.maxOffset.toFixed(1)} · ×{cityDiagnostic.scale}
              {cityDiagnostic.reason && ` · ${cityDiagnostic.reason}`}
              {cityDiagnostic.problem && ` (${cityDiagnostic.problem.map(value => value.toFixed(2)).join(', ')})`}
            </div>
          )}
          {roadDiagnostics.size > 0 && (
            <div style={{ color: '#e5e7eb', fontSize: 12, padding: '0 24px' }}>
              <ul style={{ margin: '0 0 4px', paddingLeft: 16 }}>
                {[...roadDiagnostics].map(([id, { type, scale, reason, maxOffset }]) => (
                  <li key={id}>{id} · {type} · смещение {maxOffset.toFixed(1)} · ×{scale}{reason ? ' · ' + reason : ''}</li>
                ))}
              </ul>
              <div>Пунктиром показана исходная ось, голубым итоговая, жёлтым закрепление, розовым края.</div>
            </div>
          )}
        </div>

        {/* 🎮 3D ВИД */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
          <label style={{ marginBottom: 8, color: '#fff', fontSize: 14 }}>
            <input type="checkbox" checked={wireframe} onChange={(event) => setWireframe(event.target.checked)} />
            Каркас
          </label>
          <Tile3DView result={result} size={size} features={generation.features} meshParams={params.mesh} wireframe={wireframe}
            spots={audit.spots} natureParams={natureParams} natureSeed={`${seed}:${auditTileKey(tile.id, tile.instanceIndex)}`}
            seed={seed} roadWidth={shapes.road.width} roadCurbs={params.roadCurbs} roadPreview={roadPreview} />
        </div>
      </div>

      <TileDiagnostics
        size={size}
        result={result}
        orderedFeatures={orderedFeatures}
        audit={audit}
        warnings={generation.warnings}
        meepleRadius={params.spots.meepleRadius}
      />
    </div>
  );
});
SandboxTileView.displayName = 'SandboxTileView';
