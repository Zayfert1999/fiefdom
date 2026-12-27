/** Готовит геометрию экземпляра тайла и передаёт зерно перекрёсткам для производственного кэша и аудита. */
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import type { TileGarden, TileFeature } from '@fiefdom/shared/game/types';
import type { Point } from '@fiefdom/shared/geometry/types';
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
    readonly garden?: TileGarden;
    readonly features: readonly TileFeature[];
}

export interface TileGenerationOptions {
    readonly monasteryModel?: ModelMetadata;
    /** Включить шум (по умолчанию true) */
    readonly noiseEnabled?: boolean;
    readonly onRoadDiagnostic?: (id: string, diagnostic: RoadDiagnostic) => void;
    readonly onCityDiagnostic?: (diagnostic: CityDiagnostic) => void;
}

/** Одна площадка для игровой доски и лаборатории. Сад не меняет контуры фич. */
export function gardenPlacement(garden: TileGarden | undefined, placement: GeometryParams['garden']) {
    if (!garden) return undefined;
    const { size, groundLevel, flattenStrength, flattenFade } = placement;
    const x = garden.position.x * TILE_SIZE / 100;
    const z = garden.position.y * TILE_SIZE / 100;
    // Основание GLB имеет сторону 0,35 и поворачивается вокруг центра сада.
    const half = 0.175 * size;
    const angle = garden.rotation * Math.PI / 180;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const corners: Point[] = [[-half, -half], [half, -half], [half, half], [-half, half]];
    const footprint = corners.map(([u, v]): Point => [x + u * cos - v * sin, z + u * sin + v * cos]);
    return {
        // Радиус покрывает основание GLB шириной 0,35 даже при повороте.
        groundLevel,
        flattenStrength,
        radius: Math.SQRT2 * half,
        footprint: [footprint],
        flattenFade,
        x,
        z,
        rotation: garden.rotation,
        size,
    };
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
            result: { ...result, garden: gardenPlacement(tile.garden, params.garden) },
            tessellation,
            spots,
            warnings: generated.warnings,
        };
    };

    return run();
}
