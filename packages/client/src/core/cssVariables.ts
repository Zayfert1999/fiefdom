import { COMPLITED_REGION_ANIMATION_DURATION } from '@fiefdom/shared/core/constants';

export const syncCssVariables = () => {
  document.documentElement.style.setProperty(
    '--comp-reg-anim-completion',
    `${COMPLITED_REGION_ANIMATION_DURATION}ms`
  );
};
