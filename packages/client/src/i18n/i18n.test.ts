/** Выбор языка, совместимость настроек и полнота словарей клиента. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ERROR_CODES } from '@fiefdom/shared/protocol/errors';
import { resolveLanguage } from './languages';
import { protocolErrorKey } from './protocolError';
import en from './locales/en.json';
import ru from './locales/ru.json';

function entries(dictionary: object, prefix = ''): [string, string][] {
  return Object.entries(dictionary).flatMap(([key, value]) => typeof value === 'string'
    ? [[prefix + key, value]]
    : entries(value, prefix + key + '.'));
}

afterEach(() => vi.unstubAllGlobals());

describe('Локализация клиента', () => {
  it('учитывает порядок браузера, регион, резервный английский и ручной выбор', () => {
    expect(resolveLanguage('auto', { languages: ['fr-FR', 'ru-RU', 'en-GB'], language: 'fr-FR' })).toBe('ru');
    expect(resolveLanguage('auto', { languages: ['en-GB', 'ru-RU'], language: 'en-GB' })).toBe('en');
    expect(resolveLanguage('auto', { languages: [], language: 'ru-RU' })).toBe('ru');
    expect(resolveLanguage('auto', { languages: ['fr-FR'], language: 'fr-FR' })).toBe('en');
    expect(resolveLanguage('en', { languages: ['ru-RU'], language: 'ru-RU' })).toBe('en');
  });

  it('сохраняет эталонные ключи и параметры во всех словарях', () => {
    const shape = (dictionary: object) => Object.fromEntries(entries(dictionary).map(([key, text]) => [
      key, [...text.matchAll(/\{\{\s*(\w+)[^}]*\}\}/g)].map(match => match[1]).sort(),
    ]));
    expect(shape(ru)).toEqual(shape(en));
    expect(Object.keys(en.protocol).sort()).toEqual([...ERROR_CODES, 'unknown'].sort());
  });

  it('чтит прежние настройки и переводит сетевые коды и множественные формы', async () => {
    vi.resetModules();
    const cache = new Map([['fiefdom.graphics.v1', '{"dynamicShadows":false}']]);
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => cache.get(key) ?? null,
      setItem: (key: string, value: string) => cache.set(key, value),
    });
    vi.stubGlobal('navigator', { languages: ['ru-RU'], language: 'ru-RU' });

    const { i18n } = await import('./index');
    const { updateDeviceSettings, useDeviceSettings } = await import('@/state/graphicsSettings');
    expect(useDeviceSettings.getState()).toEqual({ language: 'auto', dynamicShadows: false, ambientOcclusion: true });
    expect([1, 2, 5].map(count => i18n.t('count.tiles', { count }))).toEqual(['1 тайл', '2 тайла', '5 тайлов']);
    expect(i18n.t(protocolErrorKey('ROOM_NOT_FOUND'))).toBe('Комната не найдена');
    expect(i18n.t('notice.placedMeeple', { name: 'Ольга' })).toBe('Ольга · Новый тайл с миплом');
    expect(i18n.t('toast.showOnBoard')).toBe('Показать на поле');
    i18n.addResource('en', 'translation', 'testFallback', 'English fallback');
    expect(i18n.t('testFallback')).toBe('English fallback');

    updateDeviceSettings({ language: 'en', ambientOcclusion: false });
    expect(i18n.t('toast.showOnBoard')).toBe('Show on board');
    expect(i18n.t('count.tiles', { count: 2 })).toBe('2 tiles');
    expect(i18n.t(protocolErrorKey('NOT_HOST', 'HOST_ONLY_KICK'))).toBe('Only the host can remove players');
    expect(i18n.t(protocolErrorKey('NOT_HOST', 'UNKNOWN_DETAIL'))).toBe('Only the host can do this');
    expect(i18n.t(protocolErrorKey('UNKNOWN_CODE'))).toBe('Something went wrong');
    expect(JSON.parse(cache.get('fiefdom.graphics.v1')!)).toEqual({ language: 'en', dynamicShadows: false, ambientOcclusion: false });
  });
});
