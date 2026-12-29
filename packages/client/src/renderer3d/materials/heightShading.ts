/** Высотные атрибуты и общие uniform-параметры материалов Painterly. */
import { Color, Vector2 } from 'three';
import { FIELD_HEIGHT_TINT, PAINTERLY_TILE_COLORS } from '@/theme/renderPalette';
import { MODEL_GRADIENT_KINDS, RENDER_PARAMS, type ModelGradientKind, type VisualParams } from '../config/renderParams';

/** Ноль зарезервирован для фигур, щитов, флагов и других исключений. */
export function encodeModelHeight(kind: ModelGradientKind, y: number, min: number, max: number): number {
  const height = max - min;
  if (height <= 1e-6) return 0;
  // Категория постоянна в пределах треугольника, интерполируется только высота.
  return 2 * (1 + MODEL_GRADIENT_KINDS.indexOf(kind)) + 0.25 + Math.min(1, Math.max(0, (y - min) / height));
}

function tintRatio(hex: string) {
  const base = new Color(PAINTERLY_TILE_COLORS.field);
  const tint = new Color(hex);
  const luminance = ({ r, g, b }: Color) => r * 0.2126 + g * 0.7152 + b * 0.0722;
  tint.multiplyScalar(luminance(base) / luminance(tint));
  return new Color(tint.r / base.r, tint.g / base.g, tint.b / base.b);
}

const lowTint = { value: tintRatio(FIELD_HEIGHT_TINT.low) };
const highTint = { value: tintRatio(FIELD_HEIGHT_TINT.high) };

export function createHeightShading(params: VisualParams = RENDER_PARAMS) {
  const uFieldBrightness = { value: new Vector2() };
  const uFieldGradient = { value: false };
  const uFieldFlat = { value: 0 };
  const uModelBrightness = { value: Array.from({ length: MODEL_GRADIENT_KINDS.length + 1 }, () => new Vector2(1, 1)) };
  const uModelGradient = { value: false };
  function update({ fieldShading, modelGradient }: VisualParams) {
    const height = fieldShading.heightGradient;
    uFieldBrightness.value.set(height.lowBrightness, height.highBrightness);
    uFieldGradient.value = height.enabled;
    uFieldFlat.value = fieldShading.flatShadingStrength;
    uModelGradient.value = modelGradient.enabled;
    MODEL_GRADIENT_KINDS.forEach((kind, index) => uModelBrightness.value[index + 1].set(...modelGradient[kind]));
  }
  update(params);
  return {
    field: { uFieldBrightness, uFieldGradient, uFieldFlat, uFieldLowTint: lowTint, uFieldHighTint: highTint },
    model: { uModelBrightness, uModelGradient },
    update,
  };
}

export const DEFAULT_HEIGHT_SHADING = createHeightShading();
