/** Связывает HUD с кэшем миниатюр партии и отображает миниатюру, загрузку или ошибку. */
import { useTranslation } from 'react-i18next';
import { createContext, memo, useCallback, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { ImageOff } from 'lucide-react';
import { getTileDefinition } from '@fiefdom/shared/content/tileData';
import { useGameStore } from '@/state/useGameStore';
import { usePageHidden } from '@/app/usePageHidden';
import { ThumbnailCache, thumbnailKey, TILE_THUMBNAIL_SIZE, type ThumbnailInput } from '@/renderer3d/thumbnails/thumbnailCache';
import styles from './TileThumbnail.module.css';

const ThumbnailContext = createContext<ThumbnailCache | null>(null);

async function loadRenderer(isCurrent: () => boolean) {
  const { createTileThumbnailRenderer } = await import('@/renderer3d/thumbnails/TileThumbnailRenderer');
  return createTileThumbnailRenderer(isCurrent);
}

function afterFrame(callback: () => void, background: boolean): () => void {
  // При генерации каталога доска получает весь доступный бюджет ближайшего кадра.
  // Ограничение ожидания позволяет медленно заполнить кэш и на загруженном клиенте.
  if (background && typeof requestIdleCallback === 'function') {
    const idle = requestIdleCallback(callback, { timeout: 500 });
    return () => cancelIdleCallback(idle);
  }
  let task: ReturnType<typeof setTimeout> | undefined;
  // Отдаём кадр доске и браузеру, прежде чем начинать следующую генерацию.
  const frame = requestAnimationFrame(() => { task = setTimeout(callback, 0); });
  return () => {
    cancelAnimationFrame(frame);
    clearTimeout(task);
  };
}

export function TileThumbnailSession({ ownsTurn, children }: { ownsTurn: boolean; children: ReactNode }) {
  const hidden = usePageHidden();
  const content = useGameStore(state => state.content);
  const deckEnabled = useGameStore(state => state.enabledDeckView);
  const hand = useGameStore(state => {
    if (!ownsTurn) return null;
    if (state.phase === 'placeTile') return state.drawnTile;
    // В фазе мипла откат ещё может вернуть тот же экземпляр в руку.
    return state.phase === 'unitAction' ? state.moveSnapshot?.drawnTile ?? null : null;
  });
  const cache = useMemo(() => content ? new ThumbnailCache(loadRenderer, afterFrame) : null, [content]);

  useEffect(() => cache?.setPaused(hidden), [cache, hidden]);

  useEffect(() => {
    if (!cache) return;
    const unsubscribe = cache.registerDiagnostics();
    const syncCompletion = () => cache.setCompletionActive(useGameStore.getState().completionAnimations.length > 0);
    const unsubscribeCompletion = useGameStore.subscribe(syncCompletion);
    syncCompletion();
    return () => {
      unsubscribeCompletion();
      unsubscribe();
      cache.clear();
    };
  }, [cache]);
  useEffect(() => {
    cache?.retainHand(hand ? { source: 'instance', id: hand.id, geometrySeed: hand.geometrySeed } : null);
  }, [cache, hand]);
  useEffect(() => {
    if (cache && deckEnabled) content?.tiles.forEach(({ id }) => cache.request({ id, source: 'template' }));
  }, [cache, content, deckEnabled]);

  return <ThumbnailContext.Provider value={cache}>{children}</ThumbnailContext.Provider>;
}

export const TileThumbnail = memo((props: ThumbnailInput) => {
  const { t } = useTranslation();
  const { id, source } = props;
  const geometrySeed = source === 'instance' ? props.geometrySeed : undefined;
  const input = useMemo<ThumbnailInput>(() => geometrySeed === undefined
    ? { id, source: 'template' }
    : { id, source: 'instance', geometrySeed }, [id, geometrySeed]);
  const cache = useContext(ThumbnailContext);
  const key = thumbnailKey(input);
  const subscribe = useCallback((listener: () => void) => cache?.subscribe(key, listener) ?? (() => {}), [cache, key]);
  const snapshot = useCallback(() => cache ? cache.get(key) : null, [cache, key]);
  const image = useSyncExternalStore(subscribe, snapshot);
  useEffect(() => { cache?.request(input); }, [cache, input]);

  const hasShield = getTileDefinition(id)?.features.some(feature => feature.type === 'city' && feature.shieldSpot);
  const label = hasShield ? t('tile.shieldLabel', { id }) : t('tile.label', { id });
  return (
    <span className={styles.thumbnail} data-thumbnail={source} data-tile-id={id}
      role={image ? undefined : 'img'} aria-busy={image === undefined || undefined}
      aria-label={image ? undefined : t(image === null ? 'tile.unavailable' : 'tile.loading', { label })}>
      {image && <img src={image} alt={label} width={TILE_THUMBNAIL_SIZE} height={TILE_THUMBNAIL_SIZE} draggable={false} />}
      {image === null && <ImageOff size={20} aria-hidden="true" />}
    </span>
  );
});
TileThumbnail.displayName = 'TileThumbnail';
