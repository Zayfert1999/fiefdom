/** Публичная конфигурация партии. Базовый набор подключается при её разрешении. */
export interface GameConfig {
  readonly expansions: readonly string[];
  /** Предпочтение хоста для подсветки полей при активном дополнении. */
  readonly showRegions?: boolean;
}
