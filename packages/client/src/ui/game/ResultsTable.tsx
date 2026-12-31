/** Таблица результатов и её транспонированная мобильная версия. */
import { useTranslation } from 'react-i18next';
import { baseScoreCategories, type ScoreBreakdown, type ScoreCategoryDefinition } from '@fiefdom/shared/game/scoreCategories';
import { scoreCategoryPresentation } from './scoreCategoryPresentation';
import styles from './GameOverScreen.module.css';

export type ResultRow = {
  id: string | number; name: string; color: string; score: number;
  place: number | string; pointsByCategory?: ScoreBreakdown;
};

export function ResultsTable({ players, scoreCategories }: {
  players: readonly ResultRow[];
  scoreCategories?: readonly ScoreCategoryDefinition[];
}) {
  const { t } = useTranslation();
  const active = scoreCategories ?? baseScoreCategories.filter(category =>
    players.some(player => player.pointsByCategory?.[category.id] !== undefined));
  const visibleCategories = active.map(({ id }) => ({ key: id, ...scoreCategoryPresentation(id) }));
  const rows = players.map(player => ({
    player,
    place: player.place,
    name: <span className={styles.playerTd} title={player.name}>
      <i style={{ backgroundColor: player.color }} />{player.name}
    </span>,
  }));
  return (
        <div className={styles.tableSection}>
          <table aria-label={t("results.breakdown")}>
            <thead>
              <tr>
                <th>{t("results.rank")}</th><th>{t("game.player")}</th>
                {visibleCategories.map(cat => <th key={cat.key}><span className={styles.scoreLabel}><cat.icon size={16} aria-hidden="true" />{t(cat.label, { defaultValue: cat.key })}</span></th>)}
                <th>{t("game.total")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ player, place, name }) => (
                <tr key={player.id} data-first={place === 1}>
                  <td>{place}</td><th scope="row">{name}</th>
                  {visibleCategories.map(cat => <td key={cat.key}>{player.pointsByCategory?.[cat.key] ?? "—"}</td>)}
                  <td>{player.score}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <table aria-label={t("results.breakdown")} className={styles.compact}>
            <thead>
              <tr><th>{t("game.player")}</th>{rows.map(row => <th key={row.player.id}>{row.name}</th>)}</tr>
            </thead>
            <tbody>
              <tr><th>{t("results.rank")}</th>{rows.map(row => <td key={row.player.id}>{row.place}</td>)}</tr>
              {visibleCategories.map(cat => (
                <tr key={cat.key}>
                  <th><span className={styles.scoreLabel}><cat.icon size={16} aria-hidden="true" />{t(cat.label, { defaultValue: cat.key })}</span></th>
                  {rows.map(({ player }) => <td key={player.id}>{player.pointsByCategory?.[cat.key] ?? "—"}</td>)}
                </tr>
              ))}
              <tr><th>{t("game.total")}</th>{rows.map(row => <td key={row.player.id}>{row.player.score}</td>)}</tr>
            </tbody>
          </table>
        </div>

  );
}
