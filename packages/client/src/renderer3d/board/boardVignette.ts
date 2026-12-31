/** Строит CSS-градиент над WebGL-холстом доски. */
import type { RenderParams } from '../config/renderParams';

export function boardVignette({ color, strength, start, end }: RenderParams['vignette']): string {
  const rgb = [1, 3, 5].map(offset => Number.parseInt(color.slice(offset, offset + 2), 16)).join(' ');
  const stops = [0, 0.4, 0.7, 1].map(t => {
    const fade = t * t * (3 - 2 * t);
    return `rgb(${rgb} / ${strength * fade}) ${100 * (start + (end - start) * t)}%`;
  });
  return `radial-gradient(ellipse farthest-corner at center, ${stops.join(', ')})`;
}
