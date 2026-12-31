/** Единый экземпляр i18next для компонентов и уведомлений клиента. */
import { createInstance } from 'i18next';
import { initReactI18next } from 'react-i18next';
import { useDeviceSettings } from '@/state/graphicsSettings';
import { fallbackLanguage, languages, resolveLanguage } from './languages';
import en from './locales/en.json';
import ru from './locales/ru.json';

export const i18n = createInstance();
i18n.on('languageChanged', language => {
  if (typeof document !== 'undefined') document.documentElement.lang = language;
});

void i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, ru: { translation: ru } },
  lng: resolveLanguage(useDeviceSettings.getState().language),
  supportedLngs: Object.keys(languages),
  fallbackLng: fallbackLanguage,
  initAsync: false,
  interpolation: { escapeValue: false },
});

useDeviceSettings.subscribe((current, previous) => {
  if (current.language !== previous.language) void i18n.changeLanguage(resolveLanguage(current.language));
});

if (typeof window !== 'undefined') {
  window.addEventListener('languagechange', () => {
    if (useDeviceSettings.getState().language === 'auto') void i18n.changeLanguage(resolveLanguage('auto'));
  });
}
