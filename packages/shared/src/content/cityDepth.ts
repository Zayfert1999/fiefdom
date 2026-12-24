/** Допустимая глубина базовой формы города в зависимости от портов тайла. */
import { getPortSide, PORTS_PER_SIDE } from '../game/portUtils';
import type { TileFeature } from '../game/types';

export function cityDepthRange(city: TileFeature, features: readonly TileFeature[]): readonly [number, number] | undefined {
    const sides = city.ports.filter(port => port % PORTS_PER_SIDE === 1).map(getPortSide).sort((a, b) => a - b);
    switch (sides.length) {
        case 1: return [5, 45];
        case 2: {
            if (sides[1] - sides[0] === 2) return [-45, -5];
            const hasRoad = features.some(feature => feature.type === 'road' && feature.ports.some(port =>
                port % PORTS_PER_SIDE === 1 && !sides.includes(getPortSide(port))));
            // Размах диагонали измеряется по нормали, а не вдоль осей тайла.
            const limit = 45 / Math.SQRT2;
            return [-limit, hasRoad ? 0 : limit];
        }
        case 3: return [-45, -5];
        case 4: return [0, 0];
        default: return undefined;
    }
}
