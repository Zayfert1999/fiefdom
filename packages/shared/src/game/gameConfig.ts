/** Публичная конфигурация партии. Базовый набор подключается при её разрешении. */
export interface GameConfig {
  readonly expansions: readonly string[];
}
