/** Поддерживаемые языки интерфейса и порядок выбора языка браузера. */
export const languages = { en: 'English', ru: 'Русский' } as const;
export type Language = keyof typeof languages;
export type LanguagePreference = 'auto' | Language;
export const fallbackLanguage: Language = 'en';

export function isLanguage(value: unknown): value is Language {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(languages, value);
}

export function resolveLanguage(
  preference: LanguagePreference,
  browser: Pick<Navigator, 'languages' | 'language'> | undefined = globalThis.navigator,
): Language {
  if (preference !== 'auto') return preference;
  const preferred = browser?.languages?.length ? browser.languages : [browser?.language];
  for (const locale of preferred) {
    const language = locale?.toLowerCase().split('-')[0];
    if (isLanguage(language)) return language;
  }
  return fallbackLanguage;
}
