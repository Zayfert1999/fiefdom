/** Реальные границы декора и перевод из координат GLB в мировые единицы доски. */
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import type { Ring } from '@fiefdom/shared/geometry/types';
import { rotatePoint } from './generators/sides';
import type { JunctionKind, JunctionPlacement } from './roads/junctionPlacement';
import type { ModelMetadata } from './types';

type Bounds = ModelMetadata['bounds'];

// Снимок prepareModel после применения трансформаций. Доступен до фоновой
// загрузки декора, чтобы состав и геометрия тайла не зависели от сети.
// naturePlacement.test.ts сверяет каждую координату с игровыми GLB.
export const decorBounds = {
    well_open: { min: [-0.035749997943639755, 0, -0.030960408970713615], max: [0.035749997943639755, 0.03500000014901161, 0.030960408970713615] },
    well_bucket: { min: [-0.035749997943639755, 0, -0.030960408970713615], max: [0.035749997943639755, 0.06979931145906448, 0.030960408970713615] },
    well_roof: { min: [-0.03772981837391853, 0, -0.037029627710580826], max: [0.03777136281132698, 0.08369682729244232, 0.03700564429163933] },
    signpost: { min: [-0.04500000178813934, 0, -0.04100000113248825], max: [0.04500000178813934, 0.13500000536441803, 0.005649999715387821] },
    fountain: { min: [-0.05999999865889549, 0, -0.05999999865889549], max: [0.05999999865889549, 0.04699999839067459, 0.05999999865889549] },
} as const satisfies Record<JunctionKind | 'fountain', Bounds>;

/** Все колодцы используют ширину общего основания, указатель — размах стрелок. */
export function junctionModelScale(kind: JunctionKind, size: number): number {
    const { min, max } = decorBounds[kind === 'signpost' ? 'signpost' : 'well_open'];
    return size / (max[0] - min[0]);
}

const townWellDiameter = 0.06 * TILE_SIZE;
export function townModelScale(kind: Exclude<keyof typeof decorBounds, 'signpost'>): number {
    return kind === 'fountain' ? TILE_SIZE : junctionModelScale(kind, townWellDiameter);
}

/** Круг для отступов природы учитывает смещение origin и любой поворот. */
export function modelFootprintRadius({ min, max }: Bounds): number {
    return Math.hypot(Math.max(-min[0], max[0]), Math.max(-min[2], max[2]));
}

export function junctionRadius({ kind, size }: JunctionPlacement): number {
    return modelFootprintRadius(decorBounds[kind]) * junctionModelScale(kind, size);
}

/** Проекция габаритного бокса, включая свес крыши и несимметричные стрелки. */
export function junctionFootprint({ kind, size, rotation, x, z }: JunctionPlacement): Ring {
    const { min, max } = decorBounds[kind];
    const scale = junctionModelScale(kind, size);
    return [[min[0], min[2]], [max[0], min[2]], [max[0], max[2]], [min[0], max[2]]].map(([u, v]) => {
        const [dx, dz] = rotatePoint([u * scale, v * scale], rotation / 90);
        return [x + dx, z + dz];
    });
}
