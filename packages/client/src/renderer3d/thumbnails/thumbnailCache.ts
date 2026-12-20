/** Хранит статические миниатюры партии и отдаёт одному рендереру одну задачу за раз. */
import { diagnosticSource, logger } from '@/utils/logger';
import { isBoardRecovering, subscribeBoardRecovery } from '../board/boardRecovery';

export const TILE_THUMBNAIL_SIZE = 256;
const MAX_RENDERER_FAILURES = 2;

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
  dispose(): void;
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
    return { pending, busy: this.busy, paused: this.paused, failures: this.failures };
  }

  setPaused(paused: boolean) {
    if (this.paused === paused) return;
    this.paused = paused;
    if (paused) this.releaseRenderer();
    else {
      this.failures = 0;
      this.notifyPending();
      this.enqueue();
    }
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
    this.releaseRenderer();
    for (const [key, entry] of this.entries) this.remove(key, entry);
    this.visibleCatalog.clear();
    this.failures = 0;
  }

  private releaseRenderer() {
    this.generation++;
    this.cancelFrame?.();
    this.cancelFrame = undefined;
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    this.renderer?.dispose();
    this.renderer = undefined;
    this.busy = false;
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
    if (this.busy || this.paused || this.retryTimer || this.renderer === null) return;
    const task = this.nextTask();
    const background = task?.priority === 2;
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
      const priority = entry.input.source === 'instance' ? 0 : this.visibleCatalog.has(key) ? 1 : 2;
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
    try {
      if (this.renderer === undefined) {
        const renderer = await this.createRenderer(() => this.generation === generation);
        if (this.generation !== generation) {
          renderer?.dispose();
          return;
        }
        this.renderer = renderer;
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
        logger.warn('thumbnails', 'thumbnail-renderer-failed', 'Рендерер миниатюр недоступен', { error });
        this.renderer?.dispose();
        this.renderer = ++this.failures > MAX_RENDERER_FAILURES ? null : undefined;
        if (this.renderer !== null) {
          // Даём R3F завершить асинхронное освобождение старого контекста.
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
        if (this.renderer === null) this.notifyPending();
        else if (this.entries.get(key) === entry) this.notify(key);
        this.enqueue();
      }
    }
  }
}
