/** Базовые правила и справка по дополнениям, доступным из текущего экрана. */
import { Trans, useTranslation } from 'react-i18next';
import { Button } from './Button';
import { Modal } from './Modal';
import { useLayoutEffect, useRef, useState } from 'react';
import { Route, Church, Castle, ChevronRight } from 'lucide-react';
import { contentRegistry } from '@fiefdom/shared/content/registry';
import type { ExpansionRef } from '@fiefdom/shared/content/types';
import css from './Rules.module.css';
import layout from './designSystem.module.css';

const baseChapters = ['turn', 'meeples', 'score'] as const;
const regions = [
  { id: 'city', Icon: Castle },
  { id: 'road', Icon: Route },
  { id: 'monastery', Icon: Church },
];

export function RulesDialog({ onClose, expansions = contentRegistry.getExpansions() }: {
  onClose: () => void;
  expansions?: readonly ExpansionRef[];
}) {
  const { t } = useTranslation();
  const [step, select] = useState(0);
  const active = expansions.filter(({ id }) => id !== 'base');
  const chapters = active.length ? [...baseChapters, 'expansions'] : baseChapters;
  const chapter = chapters[step] ?? 'score';
  const next = chapters[step + 1];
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
      {chapter === 'turn' ? (
        <>
          <p>{t('rules.intro')}</p>
          <ol>
            <li><Trans i18nKey="rules.preview" /></li>
            <li><Trans i18nKey="rules.place" /></li>
            <li><Trans i18nKey="rules.claim" /></li>
          </ol>
          <div className={css.ruleCard}><Trans i18nKey="rules.camera" /></div>
        </>
      ) : chapter === 'meeples' ? (
        <>
          <p><Trans i18nKey="rules.reserve" /></p>
          <div className={css.ruleCard}>
            <b>{t('rules.noMarker')}</b>
            <p>{t('rules.occupied')}</p>
          </div>
          <p><Trans i18nKey="rules.returnMeeple" /></p>
          <p><Trans i18nKey="rules.merge" /></p>
        </>
      ) : chapter === 'score' ? (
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
      ) : active.map(({ id }) => {
        const paragraphs = t(`rules.expansionDetails.${id}`, { returnObjects: true });
        return (
          <section key={id} className={css.ruleCard}>
            <strong>{t(`expansions.${id}.name`)}</strong>
            {Array.isArray(paragraphs) && paragraphs.map(paragraph =>
              typeof paragraph === 'string' ? <p key={paragraph}>{paragraph}</p> : null)}
          </section>
        );
      })}
    </div>
  );

  return (
    <Modal title={t('rules.title')} onClose={onClose} actions={
      <Button variant="primary" className={css.gold} onClick={() => (next ? select(step + 1) : onClose())}>
        {next ? t('rules.next', { chapter: t('rules.' + next) }) : t('common.gotIt')}
        {next && <ChevronRight aria-hidden="true" />}
      </Button>
    }>
      {content}
    </Modal>
  );
}
