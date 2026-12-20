/** Ограниченная диагностическая история клиента и экспорт критического снимка. */
import { version } from '../../package.json';

type Level = 'debug' | 'info' | 'warn' | 'error';
type Category = 'app' | 'network' | 'game' | 'renderer' | 'geometry' | 'thumbnails' |
  'assets' | 'audio' | 'pwa' | 'storage' | 'system' | 'devtools';
type Fields = Record<string, string | number | boolean | null>;

const KEY = 'fiefdom.diagnostics.v1';
const TTL = 7 * 86400_000;
const LIMIT = 256 * 1024;
const now = () => Date.now();
const reportedErrors = new WeakSet<Error>();

export function cleanDiagnosticText(value: string, limit = 500): string {
  return value.slice(0, 8000)
    .replace(/(?:https?|file|blob|ws|wss):\/\/[^\s)]+/gi, url => {
      const location = /(:\d+:\d+)$/.exec(url)?.[0] ?? '';
      return '[url]' + location;
    })
    .replace(/\bBearer\s+\S+/gi, '[скрыто]')
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+\b|\b[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b/gi, '[скрыто]')
    .replace(/\b(?:[\w-]*token|password|authorization|cookie|secret|player[ _-]?name|(?:session|user|player|socket|account|auth)[ _-]?id)["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;}]+)/gi, '[скрыто]')
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b|\b[\da-f]*:[\da-f:]+:[\da-f:]+\b|::[\da-f:]+\b|\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/gi, '[скрыто]')
    .replace(/\?[^\s)]+/g, '?[скрыто]')
    .slice(0, limit);
}

function exception(value: unknown, seen = new Set<unknown>()): unknown {
  if (seen.has(value) || seen.size >= 4) return undefined;
  seen.add(value);
  if (!(value instanceof Error)) return { name: 'Error', message: 'Отклонение без объекта Error' };
  try {
    const { cause } = value as Error & { cause?: unknown };
    return {
      name: cleanDiagnosticText(value.name, 80),
      message: cleanDiagnosticText(value.message),
      stack: value.stack && cleanDiagnosticText(value.stack, 2500),
      cause: cause === undefined ? undefined : exception(cause, seen),
    };
  } catch {
    return { name: 'Error', message: 'Не удалось прочитать исключение' };
  }
}

interface Entry {
  time: number;
  level: Level;
  category: Category;
  event: string;
  message: string;
  fields?: Fields;
  context?: Record<string, Fields>;
  error?: unknown;
  count: number;
}

interface Report {
  version: 1;
  time: number;
  build: string;
  commit?: string | null;
  context: Record<string, Fields>;
  origin: Entry;
  entries: Entry[];
  recovery: Entry[];
}

const history: Entry[] = [];
const entryIncidents = new WeakMap<Entry, object>();
const providers = new Map<string, () => Fields>();
let report: Report | undefined;
let reportIncident: object | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;

function isEntry(value: unknown): value is Entry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Partial<Entry>;
  return typeof entry.time === 'number' && entry.time > now() - TTL &&
    typeof entry.event === 'string' && typeof entry.category === 'string' &&
    typeof entry.message === 'string' && typeof entry.count === 'number' &&
    ['info', 'warn', 'error'].includes(entry.level ?? '');
}

function readDiagnostics(): { history?: unknown; report?: Report } {
  try {
    const source = localStorage.getItem(KEY) ?? 'null';
    const saved = source.length * 2 <= LIMIT ? JSON.parse(source) : null;
    const candidate = saved?.report;
    if (candidate?.version === 1 && candidate.time > now() - TTL &&
        Array.isArray(candidate.entries) && Array.isArray(candidate.recovery) && isEntry(candidate.origin)) {
      return { history: saved.history, report: candidate };
    }
    return { history: saved?.history };
  } catch {
    return {};
  }
}

const initial = readDiagnostics();
if (Array.isArray(initial.history)) history.push(...initial.history.filter(isEntry).slice(-200));
report = initial.report;

export function flushDiagnostics() {
  clearTimeout(timer);
  timer = undefined;
  try {
    while (history.length && history[0].time <= now() - TTL) history.shift();
    if (report && report.time <= now() - TTL) report = undefined;
    const savedHistory = history.slice();
    // Пакетное сохранение из другой вкладки не должно стирать более новый критический снимок.
    const diskReport = readDiagnostics().report;
    const latest = diskReport && (!report || diskReport.time > report.time ||
      (diskReport.time === report.time && !reportIncident)) ? diskReport : report;
    const savedReport = latest && { ...latest, entries: latest.entries.slice(), recovery: latest.recovery.slice() };
    const serialize = () => JSON.stringify({ history: savedHistory, report: savedReport });
    const payload = serialize();
    let remaining = payload.length;
    // Учитываем размер UTF-16, используемый хранилищем браузера.
    while ((remaining + KEY.length) * 2 > LIMIT) {
      let entries: Entry[];
      if (savedReport?.entries.length && (!savedHistory.length || savedReport.entries[0].time <= savedHistory[0].time)) {
        entries = savedReport.entries;
      } else if (savedHistory.length) entries = savedHistory;
      else if (savedReport?.recovery?.length) entries = savedReport.recovery;
      else return;
      remaining -= JSON.stringify(entries.shift()).length + (entries.length ? 1 : 0);
    }
    localStorage.setItem(KEY, remaining === payload.length ? payload : serialize());
  } catch { /* История остаётся доступной в памяти. */ }
}

export function diagnosticSource(name: string, read: () => Fields) {
  providers.set(name, read);
  return () => {
    if (providers.get(name) === read) providers.delete(name);
  };
}

function readContext() {
  const context: Record<string, Fields> = {};
  if (typeof window !== 'undefined') {
    context.browser = {
      agent: cleanDiagnosticText(navigator.userAgent),
      platform: cleanDiagnosticText(navigator.platform),
      online: navigator.onLine,
      width: innerWidth,
      height: innerHeight,
      dpr: devicePixelRatio,
    };
  }
  for (const [name, read] of providers) {
    try { context[name] = read(); } catch { /* Показатели отдельной подсистемы могут быть недоступны. */ }
  }
  return context;
}

function snapshot(origin: Entry, incident?: object): Report {
  const entries = history.filter(entry => entry.time > now() - TTL);
  return { version: 1, time: now(), build: import.meta.env?.VITE_BUILD_ID ?? version,
    commit: import.meta.env?.VITE_BUILD_SHA ?? null, context: readContext(), origin,
    recovery: incident ? entries.filter(entry => entry !== origin && entryIncidents.get(entry) === incident).slice(-20) : [],
    entries: entries.map(entry => ({ ...entry })) };
}

function write(level: Level, category: Category, event: string, message: string,
  options?: { error?: unknown; fields?: Fields; critical?: boolean; incident?: object; captureContext?: boolean }) {
  if (level === 'debug' && !import.meta.env?.DEV) return;
  try {
    const fields = options?.fields && Object.fromEntries(Object.entries(options.fields).slice(0, 24)
      .map(([key, value]) => [key, typeof value === 'string' ? cleanDiagnosticText(value, 2000) : value]));
    const entry: Entry = { time: now(), level, category, event: cleanDiagnosticText(event, 100), message: cleanDiagnosticText(message),
      fields, context: options?.captureContext ? readContext() : undefined,
      error: options?.error === undefined ? undefined : exception(options.error), count: 1 };
    if (level !== 'debug' && options?.error instanceof Error) reportedErrors.add(options.error);
    if (options?.incident) entryIncidents.set(entry, options.incident);
    const repeat = !options?.critical && history.find(item => item.event === event &&
      item.category === category && item.level === level && entry.time - item.time < 10_000 &&
      entryIncidents.get(item) === options?.incident &&
      JSON.stringify(item.fields) === JSON.stringify(entry.fields));
    if (repeat) repeat.count++;
    else {
      if (level !== 'debug') {
        history.push(entry);
        if (history.length > 200) history.shift();
      }
    }
    if (options?.incident && options.incident === reportIncident && report && report.time > now() - TTL) {
      report.recovery ??= [];
      report.recovery.push(entry);
      if (report.recovery.length > 20) report.recovery.shift();
    } else if (options?.critical) {
      report = snapshot(entry, options.incident);
      reportIncident = options.incident;
    }
    if (options?.critical) {
      flushDiagnostics();
    } else if (level !== 'debug') timer ??= setTimeout(flushDiagnostics, 750);
    if (!repeat && (import.meta.env?.DEV || level === 'warn' || level === 'error')) {
      const details: unknown[] = [];
      if (entry.fields !== undefined) details.push(entry.fields);
      if (entry.error !== undefined) details.push(entry.error);
      console[level](`[${category}/${event}] ${entry.message}`, ...details);
    }
  } catch { /* Ошибка сбора диагностики не должна прерывать приложение. */ }
}

export const logger = {
  debug: write.bind(null, 'debug'),
  info: write.bind(null, 'info'),
  warn: write.bind(null, 'warn'),
  error: write.bind(null, 'error'),
};

export function downloadDiagnosticReport() {
  if (!report || report.time <= now() - TTL) return;
  const stamp = new Date(report.time).toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
  const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `fiefdom-error-${stamp}.json`;
  try { link.click(); } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}

export function initializeDiagnostics() {
  const key = Symbol.for('fiefdom.diagnosticListeners');
  const globals = window as unknown as Record<symbol, (() => void) | undefined>;
  globals[key]?.();
  const onError = (event: ErrorEvent) => {
    if (event.error instanceof Error && reportedErrors.has(event.error)) return;
    logger.error('system', 'window-error', 'Необработанная ошибка клиента', { error: event.error });
  };
  const onRejection = (event: PromiseRejectionEvent) => {
    if (event.reason instanceof Error && reportedErrors.has(event.reason)) return;
    logger.warn('system', 'promise-rejection', 'Необработанное отклонение Promise', { error: event.reason });
  };
  const onVisibility = () => { if (document.hidden) flushDiagnostics(); };
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);
  window.addEventListener('pagehide', flushDiagnostics);
  document.addEventListener('visibilitychange', onVisibility);
  globals[key] = () => {
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
    window.removeEventListener('pagehide', flushDiagnostics);
    document.removeEventListener('visibilitychange', onVisibility);
    flushDiagnostics();
  };
}
