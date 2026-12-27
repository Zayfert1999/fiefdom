/** Подпись настроек часов Фишера в локальном и сетевом лобби. */
import type { TimeControl } from '@fiefdom/shared/game/fischerClock';
import type { TFunction } from 'i18next';

export function formatTimeControl(timeControl: TimeControl, t: TFunction): string {
  const minutes = Math.floor(timeControl.baseSeconds / 60);
  const seconds = timeControl.baseSeconds % 60;
  const minuteText = t('time.minutes', { count: minutes });
  const secondText = t('time.seconds', { count: seconds });
  const base = !minutes ? secondText : !seconds ? minuteText
    : t('time.baseAndSeconds', { minutes: minuteText, seconds: secondText });
  return timeControl.incrementSeconds > 0
    ? t('time.withIncrement', { base, increment: t('time.seconds', { count: timeControl.incrementSeconds }) })
    : base;
}
