/** Проверки строгой загрузки рендера и палитры из JSON. */
import { describe, expect, it, vi } from 'vitest';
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

  it('проверяет диапазоны и профиль новых визуальных эффектов', () => {
    const { fieldShading, modelGradient, ambientOcclusion } = RENDER_PARAMS;
    expect(() => parseRenderParams({ ...RENDER_PARAMS, fieldShading: { ...fieldShading, flatShadingStrength: 1.1 } }))
      .toThrow('renderParams.fieldShading.flatShadingStrength');
    expect(() => parseRenderParams({ ...RENDER_PARAMS, modelGradient: { ...modelGradient, towers: [-0.1, 1] } }))
      .toThrow('renderParams.modelGradient.towers.0');
    expect(() => parseRenderParams({ ...RENDER_PARAMS, ambientOcclusion: { ...ambientOcclusion, radiusTileRatio: 0 } }))
      .toThrow('renderParams.ambientOcclusion.radiusTileRatio');
    expect(() => parseRenderParams({ ...RENDER_PARAMS,
      ambientOcclusion: { ...ambientOcclusion, mobile: { ...ambientOcclusion.mobile, quality: 'Unsupported' } },
    })).toThrow('renderParams.ambientOcclusion.mobile.quality');
  });

  it.each(['enabled', 'bollards'])('отклоняет удалённый переключатель дороги %s', key => {
    const { completion } = RENDER_PARAMS.effects;
    expect(() => parseRenderParams({
      ...RENDER_PARAMS,
      effects: { ...RENDER_PARAMS.effects, completion: { ...completion, road: { ...completion.road, [key]: true } } },
    })).toThrow('renderParams.effects.completion.road.' + key);
  });

  it('отклоняет исходный JSON без обязательного поля при загрузке модуля', async () => {
    const source = structuredClone(RENDER_PARAMS);
    Reflect.deleteProperty(source.shadows, 'cache');
    vi.resetModules();
    vi.doMock('./renderParams.json', () => ({ default: source }));
    try {
      await expect(import('./renderParams')).rejects.toThrow('renderParams.shadows.cache');
    } finally {
      vi.doUnmock('./renderParams.json');
      vi.resetModules();
    }
  });

  it('проверяет пространственный запас и допускает его отключение', () => {
    const source = structuredClone(RENDER_PARAMS);
    source.shadows.cache.paddingTiles = 0;
    expect(() => parseRenderParams(source)).not.toThrow();
    source.shadows.cache.paddingTiles = source.shadows.cache.safeMarginTiles;
    expect(() => parseRenderParams(source)).toThrow('renderParams.shadows.cache.safeMarginTiles');
    source.shadows.cache.paddingTiles = 1;
    source.shadows.cache.shrinkThreshold = 1;
    expect(() => parseRenderParams(source)).toThrow('renderParams.shadows.cache.shrinkThreshold');
  });

  it.each([
    ['opacity', 1.01], ['widthScale', 0], ['depthScale', -1], ['baseHeightRatio', 0],
    ['temporaryOpacityFactor', -0.01], ['liftScale', 0.9], ['polygonOffset', { factor: -1, units: Infinity }],
  ])('отклоняет неверный параметр контактной тени %s', (key, value) => {
    const source = { ...RENDER_PARAMS, unitContactShadows: { ...RENDER_PARAMS.unitContactShadows, [key]: value } };
    expect(() => parseRenderParams(source)).toThrow('renderParams.unitContactShadows.' + key);
  });

  it('проверяет порядок остановок градиента и цвет виньетки', () => {
    const source = structuredClone(RENDER_PARAMS);
    source.vignette.end = source.vignette.start;
    expect(() => parseRenderParams(source)).toThrow('renderParams.vignette.end');
    source.vignette.end = 1;
    source.vignette.color = 'black';
    expect(() => parseRenderParams(source)).toThrow('renderParams.vignette.color');
  });

  it('проверяет формат цвета и порядок границ длительности дорожной волны', () => {
    const { completion } = RENDER_PARAMS.effects;
    expect(() => parseRenderParams({ ...RENDER_PARAMS, effects: { ...RENDER_PARAMS.effects, completion: { ...completion, color: 'transparent' } } }))
      .toThrow('renderParams.effects.completion.color');
    expect(() => parseRenderParams({
      ...RENDER_PARAMS,
      effects: { ...RENDER_PARAMS.effects, completion: { ...completion, road: { ...completion.road, maxSpreadMs: 0 } } },
    })).toThrow('renderParams.effects.completion.road.minSpreadMs');
  });

  it.each([
    ['ownership', 'stripeWidth', 0],
    ['ownership', 'gapOpacity', 1.01],
    ['lastTileMarker', 'inspectionColor', '#xyzxyz'],
    ['lastTileMarker', 'length', 45],
    ['lastTileMarker', 'width', 19],
    ['lastTileMarker', 'colorLighten', 1.1],
    ['lastTileMarker', 'opacity', -0.01],
  ] as const)('проверяет effects.%s.%s', (section, key, value) => {
    const effects = RENDER_PARAMS.effects;
    expect(() => parseRenderParams({
      ...RENDER_PARAMS,
      effects: { ...effects, [section]: { ...effects[section], [key]: value } },
    })).toThrow(`renderParams.effects.${section}.${key}`);
  });

  it.each([
    ['innerBorder', { color: '#invalid' }, 'innerBorder.color'],
    ['outerBorder', { width: 3.8 }, 'outerBorder.width'],
    ['outerBorder', { opacity: -1 }, 'outerBorder.opacity'],
    ['animation', { durationMs: 0 }, 'animation.durationMs'],
    ['animation', { fadeFraction: 0 }, 'animation.fadeFraction'],
    ['animation', { startLengthFactor: 0.1 }, 'animation.startLengthFactor'],
    ['animation', { startInsetOffset: 35 }, 'animation.startInsetOffset'],
  ] as const)('проверяет вложенные параметры маркера %s', (section, patch, path) => {
    const source = structuredClone(RENDER_PARAMS);
    Object.assign(source.effects.lastTileMarker[section], patch);
    expect(() => parseRenderParams(source)).toThrow('renderParams.effects.lastTileMarker.' + path);
  });
});

describe('renderPalette', () => {
  it('проверяет обязательные цвета и сохраняет значения', () => {
    expect(parseRenderPalette(JSON.parse(JSON.stringify(PAINTERLY_PALETTE)))).toEqual(PAINTERLY_PALETTE);
    expect(() => parseRenderPalette({ ...PAINTERLY_PALETTE, grass: '#gggggg' })).toThrow('renderPalette.grass');
    expect(() => parseRenderPalette({ ...PAINTERLY_PALETTE, shield: {} })).toThrow('renderPalette.shield.rim');
  });

  it('отклоняет исходную палитру без обязательного цвета при загрузке модуля', async () => {
    const source = structuredClone(PAINTERLY_PALETTE);
    Reflect.deleteProperty(source.lighting, 'sun');
    vi.resetModules();
    vi.doMock('@/theme/renderPalette.json', () => ({ default: source }));
    try {
      await expect(import('@/theme/renderPalette')).rejects.toThrow('renderPalette.lighting.sun');
    } finally {
      vi.doUnmock('@/theme/renderPalette.json');
      vi.resetModules();
    }
  });
});
