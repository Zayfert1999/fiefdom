/** Проверяет повторное использование ортографической карты в координатах солнца. */
import type { Box3 } from 'three';

export function coversShadowView(
  cached: Box3, required: Box3, fittedWidth: number, fittedHeight: number, margin: number, shrink?: number,
): boolean {
  if (cached.isEmpty() || required.min.z < cached.min.z || required.max.z > cached.max.z) return false;
  if (required.min.x < cached.min.x + margin || required.max.x > cached.max.x - margin ||
      required.min.y < cached.min.y + margin || required.max.y > cached.max.y - margin) return false;
  // Сравниваем с видимой областью при предыдущей подгонке. Округление и
  // внутренний запас карты не должны сами по себе запускать её уменьшение.
  return shrink === undefined || !(
    required.max.x - required.min.x < fittedWidth * (1 - shrink) &&
    required.max.y - required.min.y < fittedHeight * (1 - shrink)
  );
}
