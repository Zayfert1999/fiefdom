/** Изолированный процесс Playwright использует реальный сервер с короткой колодой сценария. */
import { ServerGameState } from '../src/state/ServerGameState';

const initialize = ServerGameState.prototype.initialize;
// Состав и зерно фиксируются только в тестовом процессе. Обработчики сокетов,
// часы, снимки и проверка команд запускаются из штатной точки входа сервера.
ServerGameState.prototype.initialize = function (players, config) {
  initialize.call(this, players, config, 'fiefdom-playwright');
  if (config.expansions.includes('abbots')) {
    const garden = this.deck.find(tile => tile.id === 'tile_CFFF-G');
    const monasteries = this.deck.filter(tile => tile.id === 'tile_FFFF-M');
    if (!garden || monasteries.length < 2) throw new Error('В колоде «Аббатов» нет тайлов сценария');
    this.deck = [...monasteries.slice(0, 2), garden];
    return;
  }
  const caps = this.deck.filter(tile => tile.id === 'tile_FFRF-M');
  const last = this.deck.find(tile => tile.id === 'tile_FFFF-M');
  if (caps.length !== 2 || !last) throw new Error('В базовой колоде нет тайлов сценария');
  this.deck = [last, ...caps];
};

await import('../src/index');
