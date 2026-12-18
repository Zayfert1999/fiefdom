/** Хранит статические миниатюры партии и отдаёт одному рендереру одну задачу за раз. */
export const TILE_THUMBNAIL_SIZE = 256;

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
  private reportedError = false;
  private cancelFrame?: () => void;
  private backgroundScheduled = false;

  constructor(
    private readonly createRenderer: () => ThumbnailRenderer | Promise<ThumbnailRenderer>,
    private readonly schedule: (callback: () => void, background: boolean) => () => void,
  ) {}

  get(key: string): ThumbnailResult {
    return this.entries.get(key)?.result;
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
    this.generation++;
    this.cancelFrame?.();
    this.cancelFrame = undefined;
    for (const [key, entry] of this.entries) this.remove(key, entry);
    this.visibleCatalog.clear();
    this.renderer?.dispose();
    this.renderer = undefined;
    this.busy = false;
    this.reportedError = false;
  }

  private remove(key: string, entry: Entry): void {
    this.entries.delete(key);
    if (entry.result) URL.revokeObjectURL(entry.result);
    this.notify(key);
  }

  private notify(key: string): void {
    this.listeners.get(key)?.forEach(listener => listener());
  }

  private enqueue(): void {
    if (this.busy) return;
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
        // Если WebGL недоступен, очередь не пытается открыть новый контекст
        // для каждой карточки. Следующая партия начнёт с чистого кэша.
        this.renderer = null;
        const renderer = await this.createRenderer();
        if (this.generation !== generation) {
          renderer.dispose();
          return;
        }
        this.renderer = renderer;
      }
      if (!this.renderer) {
        entry.result = null;
        return;
      }
      if (this.entries.get(key) !== entry) return;
      const blob = await this.renderer.capture(entry.input);
      // Задача может закончиться после смены руки или выхода из партии.
      // Проверяем владение записью до создания URL, включая повторный запрос того же ключа.
      if (this.entries.get(key) === entry) entry.result = URL.createObjectURL(blob);
    } catch (error) {
      if (this.entries.get(key) === entry) {
        entry.result = null;
        if (!this.reportedError) {
          this.reportedError = true;
          console.warn('Не удалось создать миниатюру тайла', entry.input.id, error);
        }
      }
    } finally {
      if (this.generation === generation) {
        this.busy = false;
        if (this.entries.get(key) === entry) this.notify(key);
        this.enqueue();
      }
    }
  }
}
