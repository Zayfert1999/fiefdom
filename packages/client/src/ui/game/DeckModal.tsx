// packages/client/src/ui/game/DeckModal.tsx
// 🎴 Модальное окно просмотра колоды.
// Показывает шаблоны текущей партии и их возможный остаток в колоде.
// Переиспользует общий стиль модальных окон из game.module.css.

import { useEffect, useMemo } from 'react';
import { useGameStore } from '@/state/useGameStore';
import { getVirtualDeck } from '@/state/deckUtils';
import { ProceduralTile } from '@/ui/tile/ProceduralTile';
import modalStyles from '@/ui/common/modal.module.css';
import styles from './DeckModal.module.css';

interface DeckModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const DeckModal = ({ isOpen, onClose }: DeckModalProps) => {
  // ============================================
  // 🎯 Селекторы
  // ============================================
  const content = useGameStore(s => s.content);
  const board = useGameStore(s => s.board);
  const drawnTile = useGameStore(s => s.drawnTile);
  const totalTiles = useGameStore(s => s.totalTiles);

  // ============================================
  // ⌨️ Закрытие по Escape
  // ============================================
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  // ============================================
  // 🧮 Общее количество оставшихся тайлов
  // ============================================
  // Остаток колоды приходит из стора: локально — deck.length, онлайн — deckCount от сервера
  // (формула «всего − на доске − в руке» врала после пропущенных и выброшенных тайлов)
  const deckRemaining = useGameStore(s => s.deckCount);

  // ============================================
  // 📋 Сортировка: сначала с остатком, затем пустые
  // ============================================
  const tileList = useMemo(() => {
    if (!content) return [];
    return getVirtualDeck(content.tiles, board, drawnTile)
      .map(({ definition, remaining }) => ({
        id: definition.id,
        max: definition.quantity,
        remaining,
      }))
      .sort((a, b) => {
        if (a.remaining > 0 && b.remaining === 0) return -1;
        if (a.remaining === 0 && b.remaining > 0) return 1;
        return b.remaining - a.remaining;
      });
  }, [content, board, drawnTile]);

  if (!isOpen) return null;

  return (
    // ============================================
    // 🌑 Оверлей (клик закрывает модалку)
    // ============================================
    <div className={modalStyles.modalOverlay} onClick={onClose}>
      {/* ============================================
          📦 Карточка модального окна
          ============================================ */}
      <div
        className={modalStyles.modalCard}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Заголовок */}
        <div className={modalStyles.modalHeader}>
          {/* Spacer слева (для симметричного центрирования) */}
          <div style={{ width: '36px' }} />

          <h2 className={modalStyles.modalTitle}>
            🎴 Колода: {deckRemaining} / {totalTiles}
          </h2>

          {/* Кнопка закрытия */}
          <button
            className={modalStyles.modalCloseBtn}
            onClick={onClose}
            aria-label="Закрыть"
          >
            ✕
          </button>
        </div>

        {/* ============================================
            🎴 Сетка тайлов (4 колонки)
            ============================================ */}
        <div className={styles.deckGrid}>
          {tileList.map(tile => {
            const isEmpty = tile.remaining === 0;
            return (
              <div
                key={tile.id}
                className={`${styles.deckTileCard} ${isEmpty ? styles.deckTileCardEmpty : ''}`}
              >
                {/* Миниатюра тайла */}
                <div className={styles.deckTilePreview}>
                  <ProceduralTile id={tile.id} size={100} />
                </div>

                {/* Счётчик остатка */}
                <div className={styles.deckTileCount}>
                  <span>{tile.remaining}</span>
                  <span className={styles.deckTileCountMax}>/</span>
                  <span className={styles.deckTileCountMax}>{tile.max}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};