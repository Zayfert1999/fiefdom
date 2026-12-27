/** Справка по базовой партии, общая для главного меню и HUD. */
import { Trans, useTranslation } from 'react-i18next';
import { Button } from './Button';
import { Modal } from './Modal';
import { useLayoutEffect, useRef, useState } from 'react';
import { Route, Church, Wheat, Castle, ChevronRight } from 'lucide-react';
import css from './Rules.module.css';
import layout from './designSystem.module.css';

const chapters = ['turn', 'meeples', 'score'] as const;
const regions = [
  { id: 'city', Icon: Castle },
  { id: 'road', Icon: Route },
  { id: 'monastery', Icon: Church },
  { id: 'field', Icon: Wheat },
];

export function RulesDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const [step, select] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const rules = root.current;
    rules?.closest(`.${layout.modalBody}`)?.scrollTo(0, 0);
    if (rules?.closest('dialog')?.contains(document.activeElement)) {
      rules.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus({ preventScroll: true });
    }
  }, [step]);

  const content = (
    <div ref={root} className={css.rules}>
      <div className={css.platforms} role="group" aria-label={t('rules.section')}>
        {chapters.map((name, j) => (
          <Button key={name} aria-pressed={j === step} onClick={() => select(j)}>
            {t('rules.' + name)}
          </Button>
        ))}
      </div>
      {step === 0 ? (
        <>
          <p>{t('rules.intro')}</p>
          <ol>
            <li><Trans i18nKey="rules.preview" /></li>
            <li><Trans i18nKey="rules.place" /></li>
            <li><Trans i18nKey="rules.claim" /></li>
          </ol>
          <div className={css.ruleCard}><Trans i18nKey="rules.camera" /></div>
        </>
      ) : step === 1 ? (
        <>
          <p><Trans i18nKey="rules.reserve" /></p>
          <div className={css.ruleCard}>
            <b>{t('rules.noMarker')}</b>
            <p>{t('rules.occupied')}</p>
          </div>
          <p><Trans i18nKey="rules.returnMeeple" /></p>
          <p><Trans i18nKey="rules.claimField" /></p>
          <p><Trans i18nKey="rules.merge" /></p>
        </>
      ) : (
        <>
          <p>{t('rules.scoreIntro')}</p>
          <div className={css.regions}>
            {regions.map(({ Icon, id }) => (
              <div key={id}>
                <b><Icon aria-hidden="true" />{t('regions.' + id)}</b>
                <strong>{t('rules.' + id + 'Score')}</strong>
                <p>{t('rules.' + id + 'Text')}</p>
              </div>
            ))}
          </div>
          <div className={css.ruleCard}><Trans i18nKey="rules.example" /></div>
        </>
      )}
    </div>
  );

  return (
    <Modal title={t('rules.title')} onClose={onClose} actions={
      <Button variant="primary" className={css.gold} onClick={() => (step === 2 ? onClose() : select(step + 1))}>
        {step === 2 ? t('common.gotIt') : t('rules.next', { chapter: t('rules.' + chapters[step + 1]) })}
        {step !== 2 && <ChevronRight aria-hidden="true" />}
      </Button>
    }>
      {content}
    </Modal>
  );
}
