/** Загружает и проверяет JSON-наборы для песочницы независимо от каталога игры. */
import { logger } from '@/utils/logger';
import { createContentRegistry } from '@fiefdom/shared/content/contentRegistry';
import type { TileDefinition } from '@fiefdom/shared/game/types';

const urls = import.meta.glob<string>([
    '../../../../../shared/src/content/expansions/*.json',
    '!../../../../../shared/src/content/expansions/*Schema.json',
], { eager: true, query: '?url', import: 'default' });

interface LoadedFile {
    etag: string | null;
    data: unknown;
}

let files = new Map<string, LoadedFile>();
let currentTiles: readonly TileDefinition[] = [];
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

async function fetchFile(url: string): Promise<LoadedFile> {
    const previous = files.get(url);
    const response = await fetch(url, {
        cache: 'no-cache',
        headers: previous?.etag ? { 'If-None-Match': previous.etag } : {},
    });
    if (response.status === 304 && previous) return previous;
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    try {
        return { etag: response.headers.get('etag'), data: await response.json() };
    } catch (error) {
        throw Object.assign(new Error(`${url}: некорректный JSON`), { cause: error });
    }
}

async function loadTiles(): Promise<void> {
    try {
        const next = new Map(await Promise.all(Object.values(urls).map(async url =>
            [url, await fetchFile(url)] as const,
        )));
        if (next.size === files.size && [...next].every(([url, file]) => files.get(url) === file)) return;

        // ETag и каталог публикуются одновременно. Ошибка одного набора сохраняет
        // весь предыдущий снимок, включая индексы экземпляров и их зерна.
        const registry = createContentRegistry([...next.values()].map(file => file.data));
        const base = registry.getExpansion('base');
        if (!base) throw new Error('В песочнице отсутствует базовый набор');
        currentTiles = [
            ...base.tiles,
            ...registry.getExpansions().filter(expansion => expansion !== base).flatMap(expansion => expansion.tiles),
        ];
        files = next;
        for (const listener of listeners) listener();
    } catch (error) {
        logger.error('devtools', 'tile-data-loader-error', 'Ошибка загрузки наборов песочницы', { error });
    }
}

export function getTiles(): readonly TileDefinition[] {
    return currentTiles;
}

export function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}

export function reloadTiles(): void {
    loading ??= loadTiles().finally(() => { loading = null; });
}

reloadTiles();
if (import.meta.env.DEV) {
    const poll = setInterval(reloadTiles, 2000);
    import.meta.hot?.dispose(() => clearInterval(poll));
}
