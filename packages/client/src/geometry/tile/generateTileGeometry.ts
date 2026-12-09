/** Готовит геометрию экземпляра тайла и передаёт зерно перекрёсткам для производственного кэша и аудита. */
import type { Tile, TileFeature } from '@fiefdom/shared/game/types';
import { resolveTileParams, resolveTileSeed, type GeometryParams } from '../config/geometryParams';
import { generateFeatureGeometries } from './generators';
import type { ShapeParamsInput } from './generators/shapeParams';
import type { CityDiagnostic } from './cities/cityDeformation';
import { processTileGeometry } from './geometryProcessor';
import type { NoiseByType, NoiseSettings } from './geometryPostProcessor';
import type { PlazaParams } from './roads/plaza';
import type { RoadDiagnostic } from './roads/roadDeformation';
import type { SpotParams } from './spots';
import type { TessellationParams } from './tessellate';
import type { ModelMetadata } from './types';

/** Минимальные входные данные экземпляра, достаточные для геометрии. */
export interface TileGeometryInput extends Pick<Tile, 'id' | 'geometrySeed'> {
    readonly features: readonly TileFeature[];
}

export interface TileGenerationOptions {
    /** Полный набор параметров из geometryParams.json (или из песочницы) */
    readonly geometryParams?: GeometryParams;
    /** Параметры форм поверх geometryParams.shapes (город, монастырь, дорога) */
    readonly shapes?: ShapeParamsInput;
    readonly monasteryModel?: ModelMetadata;
    /** Включить шум (по умолчанию true) */
    readonly noiseEnabled?: boolean;
    /** Явное зерно вместо настроек тайла и зерна экземпляра. */
    readonly seedOverride?: string;
    readonly noise?: Partial<NoiseSettings>;
    /** Настройки шума города и дороги */
    readonly noiseByType?: NoiseByType;
    readonly onRoadDiagnostic?: (id: string, diagnostic: RoadDiagnostic) => void;
    readonly onCityDiagnostic?: (diagnostic: CityDiagnostic) => void;
    readonly tessellation?: Partial<TessellationParams>;
    /** Параметры площадей на перекрёстках */
    readonly plaza?: Partial<PlazaParams>;
    /** Параметры расчёта спотов мипла и щита */
    readonly spots?: Partial<SpotParams>;
    /** Заглушить консольные логи пайплайна (по умолчанию true) */
    readonly quiet?: boolean;
}

/** При массовом пересчёте тайлов подавляем подробные логи генераторов. */
function withQuietConsole<T>(fn: () => T): T {
    const { log, warn } = console;
    console.log = () => undefined;
    console.warn = () => undefined;
    try {
        return fn();
    } finally {
        console.log = log;
        console.warn = warn;
    }
}

export function generateTileGeometry(tile: TileGeometryInput, options: TileGenerationOptions = {}) {
    const run = () => {
        // Параметры тайла: общие + его собственные (seed, шум) из geometryParams
        const params = options.geometryParams;
        const forTile = params ? resolveTileParams(params, tile.id) : undefined;

        const seed = resolveTileSeed(tile, params, options.seedOverride);
        const noise = { ...forTile?.noise, ...options.noise };
        const noiseByType: NoiseByType = {
            city: { ...forTile?.noiseByType.city, ...options.noiseByType?.city },
            road: { ...forTile?.noiseByType.road, ...options.noise, ...options.noiseByType?.road },
        };
        const tessellation = { ...params?.tessellation, ...options.tessellation };
        const plaza = { ...params?.plaza, ...options.plaza };
        const spotParams = { ...params?.spots, ...options.spots };

        // Геометрия всегда генерируется из портов; нарисованная вручную остаётся
        // запасной, только если генератор не смог построить форму
        const shapes = {
            city: { ...params?.shapes.city, ...options.shapes?.city },
            monastery: { ...params?.shapes.monastery, ...options.shapes?.monastery },
            road: { ...params?.shapes.road, ...options.shapes?.road },
        };
        const generated = generateFeatureGeometries(tile.features, { shapes, monasteryModel: options.monasteryModel });
        const features: readonly TileFeature[] = tile.features.map((feature) => {
            const geometry = generated.geometries.get(feature.id);
            return geometry ? { ...feature, geometry } : feature;
        });

        const result = processTileGeometry(features, {
            instanceSeed: seed,
            junctionProps: params?.junctionProps,
            noiseSeed: (options.noiseEnabled ?? true) ? seed : undefined,
            noise: { ...noise, byType: noiseByType },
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
            spots: spotParams,
            shieldAnchor: forTile?.shieldAnchor,
            warnings: generated.warnings,
        };
    };

    return (options.quiet ?? true) ? withQuietConsole(run) : run();
}
