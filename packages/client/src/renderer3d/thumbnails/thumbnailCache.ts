/** Хранит статические миниатюры партии и отдаёт одному рендереру одну задачу за раз. */
import { diagnosticSource, logger } from '@/utils/logger';

export const TILE_THUMBNAIL_SIZE = 256;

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
  private renderer?: ThumbnailRenderer | null;
  private generation = 0;
  private busy = false;
  private completionActive = false;
  private paused = false;
  private creating?: Promise<void>;
  private releasing?: Promise<void>;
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

  registerDiagnostics() {
    return diagnosticSource('thumbnailQueue', () => ({ busy: this.busy, active: !!this.renderer }));
  }

  setCompletionActive(active: boolean) {
    if (this.completionActive === active) return;
    this.completionActive = active;
    this.enqueue();
  }

  setPaused(paused: boolean) {
    if (this.paused === paused) return;
    this.paused = paused;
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
    if (this.renderer === null) {
      this.entries.set(key, { input, result: null });
      this.notify(key);
      return;
    }
    this.entries.set(key, { input, result: undefined });
    this.enqueue();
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
  }

  private releaseRenderer(reason: string) {
    this.generation++;
    this.cancelFrame?.();
    this.cancelFrame = undefined;
    const disposed = this.renderer?.dispose(reason);
    this.renderer = undefined;
    this.busy = false;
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
    if (this.busy || this.releasing || this.renderer === null) return;
    const task = this.paused ? undefined : this.nextTask();
    const background = task?.priority === 1;
    if (this.cancelFrame && task && this.backgroundScheduled === background) return;
    this.cancelFrame?.();
    this.cancelFrame = undefined;
    if (task) {
      this.backgroundScheduled = background;
      this.cancelFrame = this.schedule(() => {
        this.cancelFrame = undefined;
        void this.renderNext();
      }, background);
    }
  }

  private nextTask() {
    let task: { key: string; entry: Entry; priority: number } | undefined;
    for (const [key, entry] of this.entries) {
      if (entry.result !== undefined) continue;
      const priority = entry.input.source === 'instance' ? 0 : 1;
      if (priority === 1 && this.completionActive) continue;
      if (task && priority >= task.priority) continue;
      task = { key, entry, priority };
      if (priority === 0) break;
    }
    return task;
  }

  private async renderNext(): Promise<void> {
    const task = this.paused ? undefined : this.nextTask();
    if (!task) return;

    const { key, entry } = task;
    const generation = this.generation;
    this.busy = true;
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
      if (!this.renderer) throw new ThumbnailContextError('WebGL-контекст миниатюр недоступен');
      if (this.paused || this.entries.get(key) !== entry) return;
      const blob = await this.renderer.capture(entry.input);
      // Задача может закончиться после смены руки или выхода из партии.
      // Проверяем владение записью до создания URL, включая повторный запрос того же ключа.
      if (this.generation === generation && this.entries.get(key) === entry) {
        entry.result = URL.createObjectURL(blob);
      }
    } catch (error) {
      if (this.generation !== generation) return;
      if (error instanceof ThumbnailContextError || !this.renderer) {
        logger.warn('thumbnails', 'thumbnail-renderer-failed', 'Рендерер миниатюр недоступен', {
          error,
        });
        const disposed = this.renderer?.dispose('capture-failed');
        if (disposed) this.waitForRelease(disposed);
        this.renderer = null;
        return;
      }
      if (this.entries.get(key) === entry) {
        entry.result = null;
        logger.warn('thumbnails', 'thumbnail-capture-failed', 'Не удалось создать миниатюру тайла', { error });
      }
    } finally {
      if (this.generation === generation) {
        this.busy = false;
        if (this.renderer === null) this.notifyPending();
        else if (this.entries.get(key) === entry) this.notify(key);
        this.enqueue();
      }
    }
  }
}
