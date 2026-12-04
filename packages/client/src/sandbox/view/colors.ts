/** Цвета слоёв диагностики тайла на основе общей палитры Painterly. */
import { PAINTERLY_TILE_COLORS } from '@/theme/renderPalette';
import type { TileFeature } from '@fiefdom/shared/game/types';

// ============================================
// 🎨 ЦВЕТОВАЯ СХЕМА
// ============================================

export const COLORS = {
  ...PAINTERLY_TILE_COLORS,
  shield: '#ffd700',
  meeple: '#ffffff',
} as const;

// ============================================
// 🧭 ПОРЯДОК СЛОЁВ ОТРИСОВКИ
// ============================================
// 0 — поля, рисуем нижним слоем;
// 1 — дороги;
// 2 — города и монастыри;
// 9 — неизвестное.
export const getFeatureLayer = (type: TileFeature['type']): number => {
  switch (type) {
    case 'field':
      return 0;
    case 'road':
      return 1;
    case 'city':
    case 'monastery':
      return 2;
    default:
      return 9;
  }
};

export const getFeatureFill = (feature: Pick<TileFeature, 'type'>): string => {
  switch (feature.type) {
    case 'city':
      return COLORS.city;
    case 'road':
      return COLORS.road;
    case 'field':
      return COLORS.field;
    case 'monastery':
      return COLORS.monastery;
    default:
      return '#71717a';
  }
};
