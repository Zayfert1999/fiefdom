/** Компоновка знака, названия и слогана Fiefdom на общей центральной оси. */
import { useTranslation } from 'react-i18next';
import styles from './designSystem.module.css';

export function BrandLockup({ headingLevel = 1 }: { headingLevel?: 1 | 2 }) {
  const { t } = useTranslation();
  const Heading = headingLevel === 1 ? 'h1' : 'h2';
  return (
    <header className={styles.brand}>
      <svg aria-hidden="true" viewBox="0 0 90 96" fill="currentColor">
        <path
          d="M45 4Q64 14 82 13V46Q82 72 45 91Q8 72 8 46V13Q26 14 45 4Z"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
        />
        <path
          d="M45 10Q61 18 76 18V46Q76 68 45 84Q14 68 14 46V18Q29 18 45 10Z"
          fill="none"
          stroke="currentColor"
        />
        <path d="M26 26h8v7h7v-7h8v7h7v-7h8v13l-5 5 3 19H50V53a5 5 0 0 0-10 0v10H28l3-19-5-5Z" />
        <path d="M45 67l4 4-4 4-4-4Z" />
      </svg>
      <Heading>Fiefdom</Heading>
      <span className={styles.rule} aria-hidden="true">◆</span>
      <p>{t("menu.tagline")}</p>
    </header>
  );
}
