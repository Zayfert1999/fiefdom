/** Проверяет начальный JSON, нормализацию импорта и повторное чтение экспорта песочницы. */
import { describe, expect, it } from 'vitest';
import raw from './renderParams.json';
import { DEFAULT_RENDER_PARAMS, parseRenderParams, RENDER_PARAMS, resolveRenderParams, serializeRenderParams } from './renderParams';

describe('renderParams', () => {
  it('загружает текущий JSON и дополняет недостающие группы', () => {
    expect(RENDER_PARAMS).toEqual(raw);
    expect(resolveRenderParams(null)).toEqual(DEFAULT_RENDER_PARAMS);
    expect(resolveRenderParams({ flags: { enabled: false } }).flags).toEqual({
      ...DEFAULT_RENDER_PARAMS.flags, enabled: false,
    });
  });

  it('фильтрует некорректные типы и числа, ограничивает диапазоны и приводит угол', () => {
    const { flags } = resolveRenderParams({
      flags: { enabled: 1, scale: Infinity, appearFrom: -1, wind: {
        enabled: false, directionDegrees: -450, amplitude: 0.9, frequency: '7', speed: NaN,
        secondaryAmplitude: -0.1, secondaryFrequency: 40, secondarySpeed: 30,
      } },
    });
    expect(flags).toEqual({
      enabled: true, scale: DEFAULT_RENDER_PARAMS.flags.scale, appearFrom: 0,
      wind: {
        enabled: false, directionDegrees: 270, amplitude: 0.3,
        frequency: DEFAULT_RENDER_PARAMS.flags.wind.frequency,
        speed: DEFAULT_RENDER_PARAMS.flags.wind.speed,
        secondaryAmplitude: 0, secondaryFrequency: 30, secondarySpeed: 20,
      },
    });
    expect(resolveRenderParams({ flags: { wind: { directionDegrees: 360 } } }).flags.wind.directionDegrees).toBe(0);
  });

  it('сохраняет только настройки рендера и отклоняет файл другого типа', () => {
    const params = resolveRenderParams({ flags: { scale: 1.6, previewColor: '#ffffff', wind: { directionDegrees: 90 } } });
    const data = JSON.parse(serializeRenderParams(params));
    expect(data.flags).not.toHaveProperty('previewColor');
    expect(parseRenderParams(data).params).toEqual(params);
    expect(() => parseRenderParams({ version: 1, mesh: {} })).toThrow('flags');
  });
});
