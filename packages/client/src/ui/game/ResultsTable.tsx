/** Таблица результатов и её транспонированная мобильная версия. */
import { Castle, Route, Wheat, Church } from 'lucide-react';
import styles from './GameOverScreen.module.css';

const categories = [
    { icon: Castle, key: 'city', label: 'Города' },
    { icon: Route, key: 'road', label: 'Дороги' },
    { icon: Wheat, key: 'field', label: 'Поля' },
    { icon: Church, key: 'monastery', label: 'Монастыри' },
  ] as const;

export type ResultRow = {
  id: string | number; name: string; color: string; score: number;
  place: number | string; pointsByCategory?: Partial<Record<typeof categories[number]['key'], number>>;
};

export function ResultsTable({ players }: { players: readonly ResultRow[] }) {
  const visibleCategories = categories.filter(cat => players.some(player => player.pointsByCategory?.[cat.key] !== undefined));
  const rows = players.map(player => ({
    player,
    place: player.place,
    name: <span className={styles.playerTd} title={player.name}>
      <i style={{ backgroundColor: player.color }} />{player.name}
    </span>,
  }));
  return (
        <div className={styles.tableSection}>
          <table aria-label="Очки по категориям">
            <thead>
              <tr>
                <th>Место</th><th>Игрок</th>
                {visibleCategories.map(cat => <th key={cat.key}><span className={styles.scoreLabel}><cat.icon size={16} aria-hidden="true" />{cat.label}</span></th>)}
                <th>Итого</th>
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
          <table aria-label="Очки по категориям" className={styles.compact}>
            <thead>
              <tr><th>Игрок</th>{rows.map(row => <th key={row.player.id}>{row.name}</th>)}</tr>
            </thead>
            <tbody>
              <tr><th>Место</th>{rows.map(row => <td key={row.player.id}>{row.place}</td>)}</tr>
              {visibleCategories.map(cat => (
                <tr key={cat.key}>
                  <th><span className={styles.scoreLabel}><cat.icon size={16} aria-hidden="true" />{cat.label}</span></th>
                  {rows.map(({ player }) => <td key={player.id}>{player.pointsByCategory?.[cat.key] ?? "—"}</td>)}
                </tr>
              ))}
              <tr><th>Итого</th>{rows.map(row => <td key={row.player.id}>{row.player.score}</td>)}</tr>
            </tbody>
          </table>
        </div>

  );
}
