/** Хранит статические миниатюры партии и отдаёт одному рендереру одну задачу за раз. */
import { diagnosticSource, logger } from '@/utils/logger';
import { boardRecoveryIncident, isBoardRecovering, subscribeBoardRecovery } from '../board/boardRecovery';

export const TILE_THUMBNAIL_SIZE = 256;
const MAX_RENDERER_FAILURES = 2;
const RENDERER_IDLE_MS = 7000;

export class ThumbnailContextError extends Error {}

export type ThumbnailInput =
  | { source: 'instance'; id: string; geometrySeed: string }
  | { source: 'template'; id: string };

export function thumbnailKey(input: ThumbnailInput): string {
  return input.source === 'instance'
    ? `instance:${JSON.stringify([input.id, input.geometrySeed])}`
    : `template:${input.id}`;
}

type ThumbnailResult = string | null | undefined;
type Listener = () => void;
interface Entry {
  input: ThumbnailInput;
  result: ThumbnailResult;
}

interface ThumbnailRenderer {
  capture(input: ThumbnailInput): Promise<Blob>;
  dispose(reason?: string): void | Promise<void>;
}

export class ThumbnailCache {
  private readonly entries = new Map<string, Entry>();
  private readonly listeners = new Map<string, Set<Listener>>();
  private readonly visibleCatalog = new Map<string, number>();
  private renderer?: ThumbnailRenderer | null;
  private generation = 0;
  private busy = false;
  private failures = 0;
  private paused = false;
  private completionActive = false;
  private capturingBackground = false;
  private creating?: Promise<void>;
  private releasing?: Promise<void>;
  private idleTimer?: ReturnType<typeof setTimeout>;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private cancelFrame?: () => void;
  private backgroundScheduled = false;

  constructor(
    private readonly createRenderer: (isCurrent: () => boolean) =>
      ThumbnailRenderer | undefined | Promise<ThumbnailRenderer | undefined>,
    private readonly schedule: (callback: () => void, background: boolean) => () => void,
  ) {}

  get(key: string): ThumbnailResult {
    const entry = this.entries.get(key);
    return entry && entry.result === undefined && this.renderer === null && !this.busy ? null : entry?.result;
  }

  watchBoardRecovery() {
    const sync = () => this.setPaused(isBoardRecovering());
    const unsubscribe = subscribeBoardRecovery(sync);
    const unregister = diagnosticSource('thumbnailQueue', () => this.diagnostics());
    sync();
    return () => { unsubscribe(); unregister(); };
  }

  private diagnostics() {
    let pending = 0;
    for (const entry of this.entries.values()) if (entry.result === undefined) pending++;
    return { pending, busy: this.busy, paused: this.paused, failures: this.failures,
      completionActive: this.completionActive, active: !!this.renderer, releasing: !!this.releasing };
  }

  setPaused(paused: boolean) {
    if (this.paused === paused) return;
    this.paused = paused;
    if (paused) return this.releaseRenderer('board-recovery');
    else {
      this.failures = 0;
      this.notifyPending();
      this.enqueue();
    }
  }

  setCompletionActive(active: boolean) {
    if (this.completionActive === active) return;
    this.completionActive = active;
    if (active && this.capturingBackground) this.releaseRenderer('completion');
    this.enqueue();
  }

  subscribe(key: string, listener: Listener): () => void {
    const listeners = this.listeners.get(key) ?? new Set();
    listeners.add(listener);
    this.listeners.set(key, listeners);
    return () => {
      listeners.delete(listener);
      if (!listeners.size) this.listeners.delete(key);
    };
  }

  request(input: ThumbnailInput): void {
    const key = thumbnailKey(input);
    if (this.entries.has(key)) return;
    this.entries.set(key, { input, result: undefined });
    this.enqueue();
  }

  show(input: ThumbnailInput): () => void {
    this.request(input);
    if (input.source === 'instance') return () => {};
    const key = thumbnailKey(input);
    this.visibleCatalog.set(key, (this.visibleCatalog.get(key) ?? 0) + 1);
    this.enqueue();
    return () => {
      const count = this.visibleCatalog.get(key);
      if (count && count > 1) this.visibleCatalog.set(key, count - 1);
      else this.visibleCatalog.delete(key);
      this.enqueue();
    };
  }

  retainHand(input: Extract<ThumbnailInput, { source: 'instance' }> | null): void {
    const keep = input && thumbnailKey(input);
    for (const [key, entry] of this.entries) {
      if (entry.input.source === 'instance' && key !== keep) this.remove(key, entry);
    }
    if (input) this.request(input);
    this.enqueue();
  }

  clear(): void {
    this.releaseRenderer('session-end');
    for (const [key, entry] of this.entries) this.remove(key, entry);
    this.visibleCatalog.clear();
    this.failures = 0;
  }

  private releaseRenderer(reason: string) {
    this.generation++;
    this.cancelFrame?.();
    this.cancelFrame = undefined;
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
    const disposed = this.renderer?.dispose(reason);
    this.renderer = undefined;
    this.busy = false;
    this.capturingBackground = false;
    // Устаревшая фабрика завершает создание и dispose до выдачи следующего кадра.
    const pending = this.creating && disposed ? Promise.all([this.creating, disposed]) : this.creating ?? disposed;
    if (pending && !this.releasing) this.waitForRelease(pending);
    return this.releasing;
  }

  private waitForRelease(pending: Promise<unknown>) {
    this.releasing = pending.then(() => {}, () => {}).finally(() => {
      this.releasing = undefined;
      this.enqueue();
    });
    return this.releasing;
  }

  private remove(key: string, entry: Entry): void {
    this.entries.delete(key);
    if (entry.result) URL.revokeObjectURL(entry.result);
    this.notify(key);
  }

  private notify(key: string): void {
    this.listeners.get(key)?.forEach(listener => listener());
  }

  private notifyPending() {
    for (const [key, entry] of this.entries) if (entry.result === undefined) this.notify(key);
  }

  private enqueue(): void {
    if (this.busy || this.paused || this.retryTimer || this.releasing || this.renderer === null) return;
    const task = this.nextTask();
    const background = task?.priority === 2;
    if (this.cancelFrame && task && this.backgroundScheduled === background) return;
    this.cancelFrame?.();
    this.cancelFrame = undefined;
    if (task) {
      clearTimeout(this.idleTimer);
      this.idleTimer = undefined;
      this.backgroundScheduled = background;
      this.cancelFrame = this.schedule(() => {
        this.cancelFrame = undefined;
        void this.renderNext();
      }, background);
    } else if (this.renderer && !this.idleTimer) {
      this.idleTimer = setTimeout(() => this.releaseRenderer('idle'), RENDERER_IDLE_MS);
    }
  }

  private nextTask() {
    let task: { key: string; entry: Entry; priority: number } | undefined;
    for (const [key, entry] of this.entries) {
      if (entry.result !== undefined) continue;
      const priority = entry.input.source === 'instance' ? 0 : this.visibleCatalog.has(key) ? 1 : 2;
      if (priority === 2 && this.completionActive) continue;
      if (task && priority >= task.priority) continue;
      task = { key, entry, priority };
      if (priority === 0) break;
    }
    return task;
  }

  private async renderNext(): Promise<void> {
    const task = this.nextTask();
    if (!task) return;

    const { key, entry } = task;
    const generation = this.generation;
    this.busy = true;
    this.capturingBackground = task.priority === 2;
    try {
      if (this.renderer === undefined) {
        const creation = Promise.resolve(this.createRenderer(() => this.generation === generation)).then(async renderer => {
          if (this.generation === generation) this.renderer = renderer;
          else await renderer?.dispose('cancelled-creation');
        }).finally(() => { if (this.creating === creation) this.creating = undefined; });
        this.creating = creation;
        await creation;
        if (this.generation !== generation) return;
      }
      if (!this.renderer) return;
      if (this.entries.get(key) !== entry) return;
      const blob = await this.renderer.capture(entry.input);
      // Задача может закончиться после смены руки или выхода из партии.
      // Проверяем владение записью до создания URL, включая повторный запрос того же ключа.
      if (this.generation === generation && this.entries.get(key) === entry) {
        entry.result = URL.createObjectURL(blob);
        this.failures = 0;
      }
    } catch (error) {
      if (this.generation !== generation) return;
      if (error instanceof ThumbnailContextError || !this.renderer) {
        logger.warn('thumbnails', 'thumbnail-renderer-failed', 'Рендерер миниатюр недоступен', {
          error, incident: boardRecoveryIncident(),
        });
        const disposed = this.renderer?.dispose('capture-failed');
        if (disposed) this.waitForRelease(disposed);
        this.renderer = ++this.failures > MAX_RENDERER_FAILURES ? null : undefined;
        if (this.renderer !== null) {
          // И задержка повторной попытки, и освобождение старого root блокируют очередь.
          this.retryTimer = setTimeout(() => {
            this.retryTimer = undefined;
            this.enqueue();
          }, 600);
        }
        return;
      }
      if (this.entries.get(key) === entry) {
        entry.result = null;
        logger.warn('thumbnails', 'thumbnail-capture-failed', 'Не удалось создать миниатюру тайла', { error });
      }
    } finally {
      if (this.generation === generation) {
        this.busy = false;
        this.capturingBackground = false;
        if (this.renderer === null) this.notifyPending();
        else if (this.entries.get(key) === entry) this.notify(key);
        this.enqueue();
      }
    }
  }
}
