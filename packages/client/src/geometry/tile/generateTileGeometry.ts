/** Готовит геометрию экземпляра тайла и передаёт зерно перекрёсткам для производственного кэша и аудита. */
import type { TileFeature } from '@fiefdom/shared/game/types';
import type { GeometryParams } from '../config/geometryParams';
import { generateFeatureGeometries } from './generators';
import type { CityDiagnostic } from './cities/cityDeformation';
import { processTileGeometry } from './geometryProcessor';
import type { RoadDiagnostic } from './roads/roadDeformation';
import type { ModelMetadata } from './types';

/** Минимальные входные данные экземпляра, достаточные для геометрии. */
export interface TileGeometryInput {
    readonly id: string;
    readonly geometrySeed: string;
    readonly features: readonly TileFeature[];
}

export interface TileGenerationOptions {
    readonly monasteryModel?: ModelMetadata;
    /** Включить шум (по умолчанию true) */
    readonly noiseEnabled?: boolean;
    readonly onRoadDiagnostic?: (id: string, diagnostic: RoadDiagnostic) => void;
    readonly onCityDiagnostic?: (diagnostic: CityDiagnostic) => void;
}

export function generateTileGeometry(tile: TileGeometryInput, params: GeometryParams, options: TileGenerationOptions = {}) {
    const run = () => {
        const { geometrySeed: seed } = tile;
        const { shapes, tessellation, noise, noiseByType, plaza, spots } = params;
        // Геометрия всегда генерируется из портов; нарисованная вручную остаётся
        // запасной, только если генератор не смог построить форму
        const generated = generateFeatureGeometries(tile.features, { shapes, monasteryModel: options.monasteryModel });
        const features: readonly TileFeature[] = tile.features.map((feature) => {
            const geometry = generated.geometries.get(feature.id);
            return geometry ? { ...feature, geometry } : feature;
        });

        const result = processTileGeometry(features, {
            instanceSeed: seed,
            junctionProps: params.junctionProps,
            noiseSeed: (options.noiseEnabled ?? true) ? seed : undefined,
            noise,
            cityNoise: noiseByType.city,
            roadNoise: noiseByType.road,
            tessellation,
            plaza,
            roadShape: shapes.road,
            monasteryShape: shapes.monastery,
            monasteryModel: options.monasteryModel,
            onRoadDiagnostic: options.onRoadDiagnostic,
            onCityDiagnostic: options.onCityDiagnostic,
        });

        return {
            seed,
            features,
            result,
            tessellation,
            spots,
            warnings: generated.warnings,
        };
    };

    return run();
}
