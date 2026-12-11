/** Проверки строгой загрузки рендера и палитры из JSON. */
import { describe, expect, it } from 'vitest';
import { PAINTERLY_PALETTE, parseRenderPalette } from '@/theme/renderPalette';
import { parseRenderParams, RENDER_PARAMS, serializeRenderParams } from './renderParams';

describe('renderParams', () => {
  it('сохраняет конфигурацию при записи и чтении', () => {
    const { props } = RENDER_PARAMS;
    expect(props.flags.scale).toBe(0.7);
    expect(props.flags.wind.directionDegrees).toBe(45);
    expect(parseRenderParams(JSON.parse(serializeRenderParams(RENDER_PARAMS))).params).toEqual(RENDER_PARAMS);
  });

  it('отклоняет старые поля, пропуски и неверный тип', () => {
    expect(() => parseRenderParams({ ...RENDER_PARAMS, flags: {} })).toThrow('renderParams.flags');
    expect(() => parseRenderParams({ ...RENDER_PARAMS, props: {} })).toThrow('renderParams.props.flags');
    expect(() => parseRenderParams({ ...RENDER_PARAMS, renderer: { toneMappingExposure: NaN } }))
      .toThrow('renderParams.renderer.toneMappingExposure');
  });

  it('проверяет формат цвета и порядок границ длительности дорожной волны', () => {
    const { completion } = RENDER_PARAMS.effects;
    expect(() => parseRenderParams({ ...RENDER_PARAMS, effects: { completion: { ...completion, color: 'transparent' } } }))
      .toThrow('renderParams.effects.completion.color');
    expect(() => parseRenderParams({
      ...RENDER_PARAMS,
      effects: { completion: { ...completion, road: { ...completion.road, maxSpreadMs: 0 } } },
    })).toThrow('renderParams.effects.completion.road.minSpreadMs');
  });
});

describe('renderPalette', () => {
  it('проверяет обязательные цвета и сохраняет значения', () => {
    expect(parseRenderPalette(JSON.parse(JSON.stringify(PAINTERLY_PALETTE)))).toEqual(PAINTERLY_PALETTE);
    expect(() => parseRenderPalette({ ...PAINTERLY_PALETTE, grass: '#gggggg' })).toThrow('renderPalette.grass');
    expect(() => parseRenderPalette({ ...PAINTERLY_PALETTE, shield: {} })).toThrow('renderPalette.shield.rim');
  });
});
