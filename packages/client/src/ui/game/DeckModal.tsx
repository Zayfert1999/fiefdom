// packages/client/src/ui/game/DeckModal.tsx
// 🎴 Модальное окно просмотра колоды.
// Показывает шаблоны текущей партии и их возможный остаток в колоде.

import { useMemo } from 'react';
import { useGameStore } from '@/state/useGameStore';
import { getVirtualDeck } from '@/state/deckUtils';
import { ProceduralTile } from '@/ui/tile/ProceduralTile';
import { Modal } from '../common/Modal';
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
    <Modal title="Колода" onClose={onClose} allowDialogHotkeys>
        <h3 className={styles.remaining}>Осталось тайлов · {deckRemaining} / {totalTiles}</h3>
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
    </Modal>
  );
};