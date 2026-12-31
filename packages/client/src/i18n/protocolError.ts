/** Переводим известные ошибки протокола и скрываем неизвестные детали сервера. */
import en from './locales/en.json';

export function protocolErrorKey(code: string, detail?: string): string {
  const known = (value: string) => Object.prototype.hasOwnProperty.call(en.protocol, value);
  if (detail && known(detail)) return 'protocol.' + detail;
  return known(code) ? 'protocol.' + code : 'protocol.unknown';
}
