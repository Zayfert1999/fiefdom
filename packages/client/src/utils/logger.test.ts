/** Проверяет уровни, восстановление и экспорт ограниченной диагностической истории. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const KEY = 'fiefdom.diagnostics.v1';
const DAY = 86400_000;
let stored: Map<string, string>;

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  stored = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
  });
  for (const level of ['debug', 'info', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation(() => {});
  }
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const persisted = () => JSON.parse(stored.get(KEY)!);

it('пишет в буфер по уровням, агрегирует повторы и сохраняет историю пакетно', async () => {
  vi.stubEnv('DEV', false);
  const { logger } = await import('./logger');
  logger.debug('app', 'trace', 'Отладка');
  logger.info('game', 'game-started', 'Партия началась');
  logger.warn('network', 'timeout', 'Сервер не ответил');
  logger.warn('network', 'timeout', 'Сервер не ответил');
  logger.error('network', 'connection', 'Соединение потеряно');
  expect(console.debug).not.toHaveBeenCalled();
  expect(console.info).not.toHaveBeenCalled();
  expect(console.warn).toHaveBeenCalledOnce();
  expect(console.error).toHaveBeenCalledOnce();
  expect(stored.has(KEY)).toBe(false);
  vi.runOnlyPendingTimers();
  expect(persisted().history).toMatchObject([
    { event: 'game-started', count: 1 }, { event: 'timeout', count: 2 }, { event: 'connection', count: 1 },
  ]);
});

it('показывает debug только в консоли и один раз подключает глобальные обработчики', async () => {
  vi.stubEnv('DEV', true);
  const { initializeDiagnostics, logger } = await import('./logger');
  const browser = new EventTarget();
  vi.stubGlobal('window', browser);
  vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: true }));
  initializeDiagnostics();
  initializeDiagnostics();

  const error = new Error('Восстанавливаемый сбой');
  logger.warn('renderer', 'frame-failed', 'Кадр прерван', { error });
  logger.debug('app', 'trace', 'Отладка');
  logger.info('app', 'started', 'Клиент запущен');
  browser.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: error }));
  browser.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: new Error('Новый сбой') }));
  browser.dispatchEvent(new Event('pagehide'));

  expect(console.debug).toHaveBeenCalledOnce();
  expect(console.info).toHaveBeenCalledExactlyOnceWith('[app/started] Клиент запущен');
  expect(console.warn).toHaveBeenNthCalledWith(1, '[renderer/frame-failed] Кадр прерван',
    expect.objectContaining({ name: 'Error', message: error.message }));
  expect(persisted().history).toMatchObject([
    { event: 'frame-failed', count: 1 }, { event: 'started', count: 1 }, { event: 'promise-rejection', count: 1 },
  ]);
});

it('сохраняет исходный сбой, восстанавливает историю и экспортирует JSON после перезагрузки', async () => {
  const { flushDiagnostics, logger } = await import('./logger');
  const error = new Error('password=hunter2 playerName="Private Name" https://example.org/a?token=secret 192.0.2.1');
  Object.assign(error, { cause: error });
  const incident = {};
  logger.info('game', 'tile-placed', 'Тайл размещён');
  logger.error('renderer', 'board-context-lost', 'Контекст потерян', { error, critical: true, incident });
  logger.error('renderer', 'board-recovery-exhausted', 'Не удалось восстановить', { critical: true, incident });
  for (let i = 0; i < 205; i++) logger.info('app', `event-${i}`, 'Событие');
  flushDiagnostics();
  expect(persisted().history).toHaveLength(200);
  expect(persisted().report).toMatchObject({
    origin: { event: 'board-context-lost', error: { name: 'Error', stack: expect.any(String) } },
    entries: [{ event: 'tile-placed' }, { event: 'board-context-lost' }],
    recovery: [{ event: 'board-recovery-exhausted' }],
  });
  expect(stored.get(KEY)).not.toMatch(/hunter2|Private Name|example\.org|secret|192\.0\.2\.1/);

  vi.resetModules();
  const { downloadDiagnosticReport, flushDiagnostics: flushAfterReload } = await import('./logger');
  const link = { href: '', download: '', click: vi.fn() };
  vi.stubGlobal('document', { createElement: () => link });
  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:report');
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  downloadDiagnosticReport();
  expect(link.download).toMatch(/^fiefdom-error-\d{8}-\d{6}\.json$/);
  expect(link.click).toHaveBeenCalledOnce();
  expect(JSON.parse(await (create.mock.calls[0][0] as Blob).text())).toEqual(persisted().report);
  vi.runOnlyPendingTimers();
  expect(revoke).toHaveBeenCalledWith('blob:report');

  vi.setSystemTime(Date.now() + 7 * DAY + 1);
  flushAfterReload();
  expect(persisted()).toEqual({ history: [] });
});

it('соблюдает лимит хранилища и переживает запрет доступа и повреждённые записи', async () => {
  stored.set(KEY, 'повреждённая запись');
  const { logger, flushDiagnostics } = await import('./logger');
  for (let i = 0; i < 200; i++) {
    logger.info('app', `event-${i}`, 'Событие', { fields: { detail: 'а'.repeat(2000) } });
  }
  logger.error('app', 'startup-failed', 'Сбой загрузки', { critical: true, error: new Error('Сбой') });
  expect((stored.get(KEY)!.length + KEY.length) * 2).toBeLessThanOrEqual(256 * 1024);
  expect(persisted().report.origin.event).toBe('startup-failed');
  vi.stubGlobal('localStorage', {
    getItem() { throw new Error('Запрещено'); },
    setItem() { throw new Error('Переполнено'); },
  });
  expect(flushDiagnostics).not.toThrow();
  vi.resetModules();
  const blocked = await import('./logger');
  expect(() => blocked.logger.error('app', 'blocked', 'Сбой', { critical: true })).not.toThrow();
});

it('сохраняет критический отчёт, записанный в другой вкладке', async () => {
  const idleTab = await import('./logger');
  vi.resetModules();
  const activeTab = await import('./logger');
  activeTab.logger.error('app', 'startup-failed', 'Сбой загрузки', { critical: true });
  idleTab.logger.info('game', 'game-ended', 'Партия завершена');
  idleTab.flushDiagnostics();
  expect(persisted()).toMatchObject({
    history: [{ event: 'game-ended' }],
    report: { origin: { event: 'startup-failed' } },
  });
});

it('включает потерю контекста миниатюр, доставленную до события доски, в тот же отчёт', async () => {
  const { logger } = await import('./logger');
  const incident = {};
  logger.warn('thumbnails', 'thumbnail-context-lost', 'Контекст потерян');
  logger.warn('thumbnails', 'thumbnail-context-lost', 'Контекст потерян', { incident });
  logger.error('renderer', 'board-context-lost', 'Контекст потерян', { critical: true, incident });
  expect(persisted().report).toMatchObject({
    origin: { event: 'board-context-lost' },
    recovery: [{ event: 'thumbnail-context-lost', count: 1 }],
  });
});
