/** Проверяет ключи, порядок очереди и владение Blob URL без создания WebGL-контекста. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ThumbnailCache, thumbnailKey, type ThumbnailInput } from './thumbnailCache';

const hand = { source: 'instance', id: 'tile_FFFF-M', geometrySeed: 'seed-1' } as const;
const catalog = { source: 'template', id: hand.id } as const;
const nextHand = { ...hand, geometrySeed: 'seed-2' };
const blob = new Blob(['image']);

function deferredBlob() {
  let resolve!: (value: Blob) => void;
  const promise = new Promise<Blob>(finish => { resolve = finish; });
  return { promise, resolve };
}

function setup(capture = vi.fn<(input: ThumbnailInput) => Promise<Blob>>().mockResolvedValue(blob)) {
  const dispose = vi.fn<() => void | Promise<void>>();
  const factory = vi.fn<() => { capture: typeof capture; dispose: typeof dispose } |
    Promise<{ capture: typeof capture; dispose: typeof dispose }>>(() => ({ capture, dispose }));
  const frames = new Set<() => void>();
  const cache = new ThumbnailCache(factory, run => {
    frames.add(run);
    return () => { frames.delete(run); };
  });
  const advance = async () => {
    const frame = frames.values().next().value;
    if (frame) {
      frames.delete(frame);
      frame();
    }
    if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(0);
    else await new Promise(resolve => setTimeout(resolve, 0));
  };
  let serial = 0;
  const createUrl = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:test-${++serial}`);
  const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  return { cache, capture, dispose, factory, frames, advance, createUrl, revokeUrl };
}

afterEach(() => vi.restoreAllMocks());

describe('миниатюры тайлов', () => {
  it('различает шаблоны и оригинальные зерна экземпляров', () => {
    expect(thumbnailKey(catalog)).toBe('template:tile_FFFF-M');
    expect(thumbnailKey(hand)).toBe('instance:["tile_FFFF-M","seed-1"]');
    expect(new Set([
      thumbnailKey(hand), thumbnailKey(nextHand), thumbnailKey(catalog),
      thumbnailKey({ ...hand, geometrySeed: hand.id }),
      thumbnailKey({ ...catalog, id: 'tile_RFRF' }),
    ]).size).toBe(5);
  });

  it('даёт приоритет руке, затем каталогу и переиспользует готовые снимки', async () => {
    const { cache, advance, capture, factory } = setup();
    const visible = { ...catalog, id: 'tile_RFRF' };
    cache.request(catalog);
    cache.request(visible);
    cache.request(visible);
    const notify = vi.fn();
    const unsubscribe = cache.subscribe(thumbnailKey(hand), notify);
    cache.retainHand(hand);
    cache.request(hand);
    await advance();
    await advance();
    await advance();
    expect(capture.mock.calls.map(([input]) => input)).toEqual([hand, catalog, visible]);
    expect(factory).toHaveBeenCalledOnce();
    expect(notify).toHaveBeenCalledOnce();
    const url = cache.get(thumbnailKey(visible));

    cache.request(visible);
    await advance();
    expect(cache.get(thumbnailKey(visible))).toBe(url);
    expect(capture).toHaveBeenCalledTimes(3);
    unsubscribe();
  });

  it('возвращает состояние ошибки и продолжает очередь после сбоя', async () => {
    const { cache, capture, advance } = setup();
    capture.mockRejectedValueOnce(new Error('WebGL недоступен'));
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    cache.request(hand);
    cache.request(catalog);
    await advance();
    await advance();
    expect(cache.get(thumbnailKey(hand))).toBeNull();
    expect(cache.get(thumbnailKey(catalog))).toBe('blob:test-1');
    cache.request(hand);
    await advance();
    expect(capture).toHaveBeenCalledTimes(2);
    expect(warning).toHaveBeenCalledOnce();
  });

  it('ограничивает попытки создания WebGL для всей очереди', async () => {
    vi.useFakeTimers();
    const { cache, factory, advance } = setup();
    try {
      factory.mockImplementation(() => { throw new Error('WebGL недоступен'); });
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      cache.request(hand);
      cache.request(catalog);
      await advance();
      await advance();
      await advance();
      expect(cache.get(thumbnailKey(hand))).toBeNull();
      expect(cache.get(thumbnailKey(catalog))).toBeNull();
      const notify = vi.fn();
      cache.subscribe(thumbnailKey(nextHand), notify);
      cache.retainHand(nextHand);
      expect(cache.get(thumbnailKey(nextHand))).toBeNull();
      expect(notify).toHaveBeenCalledOnce();
      expect(factory).toHaveBeenCalledOnce();
    } finally {
      cache.clear();
      vi.useRealTimers();
    }
  });

  it('отбрасывает запоздалый кадр при смене экземпляра', async () => {
    const { cache, capture, advance, createUrl, revokeUrl } = setup();
    const first = deferredBlob();
    capture.mockReturnValueOnce(first.promise);
    cache.retainHand(hand);
    await advance();
    cache.retainHand(nextHand);
    first.resolve(blob);
    await Promise.resolve();
    expect(createUrl).not.toHaveBeenCalled();
    await advance();
    expect(cache.get(thumbnailKey(hand))).toBeUndefined();
    expect(cache.get(thumbnailKey(nextHand))).toBe('blob:test-1');
    cache.retainHand(null);
    expect(revokeUrl).toHaveBeenCalledWith('blob:test-1');
  });

  it('сбрасывает кадры и очередь партии, включая активную задачу с тем же ключом', async () => {
    const { cache, capture, advance, createUrl, revokeUrl, dispose, frames } = setup();
    cache.request(catalog);
    await advance();
    const stale = deferredBlob();
    capture.mockReturnValueOnce(stale.promise);
    cache.request(hand);
    await advance();
    cache.clear();
    expect(revokeUrl).toHaveBeenCalledWith('blob:test-1');
    expect(dispose).toHaveBeenCalledOnce();

    cache.request(catalog);
    cache.clear();
    expect(frames.size).toBe(0);
    cache.retainHand(hand);
    await advance();
    stale.resolve(blob);
    await Promise.resolve();
    expect(cache.get(thumbnailKey(hand))).toBe('blob:test-2');
    expect(createUrl).toHaveBeenCalledTimes(2);
  });

  it('переиспользует рендерер после простоя и освобождает его при выходе', async () => {
    vi.useFakeTimers();
    const { cache, dispose, advance, factory } = setup();
    try {
      cache.request(catalog);
      await advance();
      await vi.advanceTimersByTimeAsync(8000);
      expect(dispose).not.toHaveBeenCalled();
      cache.retainHand(hand);
      await advance();
      expect(factory).toHaveBeenCalledOnce();
      expect(cache.get(thumbnailKey(hand))).toBe('blob:test-2');
    } finally {
      cache.clear();
      vi.useRealTimers();
    }
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('завершает текущий захват и приостанавливает каталог до конца анимации', async () => {
    const { cache, capture, dispose, advance } = setup();
    const pending = deferredBlob();
    const nextCatalog = { ...catalog, id: 'tile_RFRF' };
    capture.mockReturnValueOnce(pending.promise);
    cache.request(catalog);
    cache.request(nextCatalog);
    await advance();
    cache.setCompletionActive(true);
    cache.retainHand(hand);
    await advance();
    expect(capture).toHaveBeenCalledOnce();
    pending.resolve(blob);
    await Promise.resolve();
    await advance();
    expect(dispose).not.toHaveBeenCalled();
    expect(cache.get(thumbnailKey(hand))).toBe('blob:test-2');
    expect(cache.get(thumbnailKey(nextCatalog))).toBeUndefined();
    cache.setCompletionActive(false);
    await advance();
    expect(cache.get(thumbnailKey(nextCatalog))).toBe('blob:test-3');
    cache.clear();
  });
});
