/** Синхронизация CSS-переменных с общими интервалами анимаций. */
import { COMPLITED_REGION_ANIMATION_DURATION } from '@fiefdom/shared/game/constants';

export const syncCssVariables = () => {
  document.documentElement.style.setProperty(
    '--comp-reg-anim-completion',
    `${COMPLITED_REGION_ANIMATION_DURATION}ms`
  );
};
