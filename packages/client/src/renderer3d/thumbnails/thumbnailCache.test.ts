/** Проверяет ключи, порядок очереди и владение PNG без создания WebGL-контекста. */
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

  it('даёт приоритет руке, затем открытому каталогу и переиспользует готовые снимки', async () => {
    const { cache, advance, capture, factory } = setup();
    const visible = { ...catalog, id: 'tile_RFRF' };
    cache.request(catalog);
    cache.request(visible);
    const hide = cache.show(visible);
    const notify = vi.fn();
    const unsubscribe = cache.subscribe(thumbnailKey(hand), notify);
    cache.retainHand(hand);
    cache.request(hand);
    await advance();
    await advance();
    await advance();
    expect(capture.mock.calls.map(([input]) => input)).toEqual([hand, visible, catalog]);
    expect(factory).toHaveBeenCalledOnce();
    expect(notify).toHaveBeenCalledOnce();
    const url = cache.get(thumbnailKey(visible));
    hide();
    cache.show(visible);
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
      await vi.advanceTimersByTimeAsync(600);
      await advance();
      await vi.advanceTimersByTimeAsync(600);
      await advance();
      expect(cache.get(thumbnailKey(hand))).toBeNull();
      expect(cache.get(thumbnailKey(catalog))).toBeNull();
      expect(factory).toHaveBeenCalledTimes(3);
    } finally {
      cache.clear();
      vi.useRealTimers();
    }
  });

  it('сохраняет готовую PNG и повторяет прерванную задачу после восстановления доски', async () => {
    const { cache, capture, dispose, frames, advance, createUrl, factory } = setup();
    cache.request(catalog);
    await advance();
    const pending = deferredBlob();
    capture.mockReturnValueOnce(pending.promise);
    cache.retainHand(hand);
    await advance();
    cache.setPaused(true);
    pending.resolve(blob);
    await Promise.resolve();
    expect(dispose).toHaveBeenCalledOnce();
    expect(frames.size).toBe(0);
    expect(createUrl).toHaveBeenCalledOnce();
    expect(cache.get(thumbnailKey(catalog))).toBe('blob:test-1');
    cache.setPaused(false);
    await advance();
    expect(factory).toHaveBeenCalledTimes(2);
    expect(cache.get(thumbnailKey(hand))).toBe('blob:test-2');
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

  it('освобождает простаивающий рендерер без отзыва PNG и ждёт окончания dispose', async () => {
    vi.useFakeTimers();
    const { cache, capture, dispose, frames, advance, revokeUrl, factory } = setup();
    try {
      const released = deferredBlob();
      dispose.mockReturnValueOnce(released.promise.then(() => {}));
      cache.request(catalog);
      await advance();
      await vi.advanceTimersByTimeAsync(6999);
      expect(dispose).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(dispose).toHaveBeenCalledOnce();
      expect(cache.get(thumbnailKey(catalog))).toBe('blob:test-1');
      expect(revokeUrl).not.toHaveBeenCalled();
      cache.retainHand(hand);
      expect(frames.size).toBe(0);
      expect(factory).toHaveBeenCalledOnce();
      released.resolve(blob);
      await vi.advanceTimersByTimeAsync(0);
      await advance();
      expect(capture.mock.calls.map(([input]) => input)).toEqual([catalog, hand]);
      expect(factory).toHaveBeenCalledTimes(2);
    } finally {
      cache.clear();
      vi.useRealTimers();
    }
  });

  it('отменяет фоновый кадр при завершении региона и обслуживает руку до окончания анимации', async () => {
    const { cache, capture, dispose, frames, advance } = setup();
    const pending = deferredBlob();
    capture.mockReturnValueOnce(pending.promise);
    cache.request(catalog);
    await advance();
    cache.setCompletionActive(true);
    expect(dispose).toHaveBeenCalledOnce();
    cache.request(hand);
    await advance();
    pending.resolve(blob);
    expect(cache.get(thumbnailKey(hand))).toBe('blob:test-1');
    expect(cache.get(thumbnailKey(catalog))).toBeUndefined();
    expect(frames.size).toBe(0);
    cache.setCompletionActive(false);
    await advance();
    expect(cache.get(thumbnailKey(catalog))).toBe('blob:test-2');
    cache.clear();
  });

  it('приостанавливает фабрику на смене поколения до освобождения запоздалого рендерера', async () => {
    const { cache, capture, dispose, frames, advance, factory } = setup();
    const created = deferredBlob();
    const released = deferredBlob();
    factory.mockReturnValueOnce(created.promise.then(() => ({ capture, dispose })));
    dispose.mockReturnValueOnce(released.promise.then(() => {}));
    cache.request(catalog);
    await advance();
    const teardown = cache.setPaused(true);
    cache.setPaused(false);
    created.resolve(blob);
    await advance();
    expect(dispose).toHaveBeenCalledWith('cancelled-creation');
    expect(factory).toHaveBeenCalledOnce();
    expect(capture).not.toHaveBeenCalled();
    expect(frames.size).toBe(0);
    released.resolve(blob);
    await teardown;
    await advance();
    expect(factory).toHaveBeenCalledTimes(2);
    expect(cache.get(thumbnailKey(catalog))).toBe('blob:test-1');
    cache.clear();
  });
});
