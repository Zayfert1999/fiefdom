/** Панель хода передаёт команды из интерфейса и отмечает границы перекрытия поля для камеры. */
import { Clock, RotateCw } from 'lucide-react';
import { useGameStore } from '@/state/useGameStore';
import { ProceduralTile } from '@/ui/tile/ProceduralTile';
import { MoveButtons } from './MoveButtons';
import { Button } from '../common/Button';
import Meeple from '@/assets/svg/meeples/meeple.svg?react';
import styles from './game.module.css';

export function ActionPanel({ ownsTurn }: { ownsTurn: boolean }) {
  const network = useGameStore(s => s.roomId !== null);
  const phase = useGameStore(s => s.phase);
  const drawnTile = useGameStore(s => s.drawnTile);
  const preview = useGameStore(s => s.previewTile);
  const player = useGameStore(s => s.players[s.currentTurn]);
  // Фигура текущей примерки помечена в состоянии игры, порядок записей не важен.
  const selected = useGameStore(s => {
    if (s.phase !== 'placeMeeple') return false;
    for (const tile of s.board.values()) {
      if (tile.meeple?.isTemporary) return true;
    }
    return false;
  });
  const { confirmPreview, cancelPreview, rotatePreview, confirmMeeple, rollbackMove } = useGameStore.getState();

  // После тайм-аута рука уже сброшена, а до завершения показа ход остаётся
  // у выбывшего игрока. Сама очередь и переход к итогам принадлежат store.
  const finalScoring = useGameStore(s => s.roomId === null && s.completionAnimations.length > 0 && (
    (s.phase === 'endTurn' && s.deckCount === 0) ||
    (!s.drawnTile && s.timedOutPlayerIds.includes(s.players[s.currentTurn]?.id))
  ));
  if (finalScoring) return (
    <section className={styles.actionPanel} data-camera-occluder data-step="waiting" aria-label="Подсчёт очков">
      <Button onClick={() => useGameStore.getState().skipScoreAnimations()}>
        <Clock size={20} aria-hidden="true" /> Подсчёт очков · Пропустить
      </Button>
    </section>
  );

  if (!player) return null;
  if (phase === 'endTurn') return network ? (
    <section className={styles.actionPanel} data-camera-occluder data-step="waiting" role="status">Завершение хода…</section>
  ) : null;
  if (ownsTurn && phase !== 'placeMeeple' && (phase !== 'placeTile' || !drawnTile)) return null;

  return (
    <section className={styles.actionPanel} data-camera-occluder aria-label="Действия хода" data-step={!ownsTurn ? "waiting" : phase === "placeMeeple" ? "meeple" : preview ? "preview" : "tile"}>
      {!ownsTurn ? <span>Ход игрока · {player.name}</span> : phase === 'placeMeeple' ? (
        <>
          <span className={styles.reserve} data-empty={player.meepleCount === 0} title="Запас миплов">
            <Meeple width={32} height={32} color={player.color} aria-hidden="true" />×{player.meepleCount}
          </span>
          <MoveButtons meeple selected={selected} onCancel={rollbackMove} onConfirm={confirmMeeple} />
        </>
      ) : preview ? (
        <>
          <Button data-game-action onClick={rotatePreview} disabled={preview.validRotations.length < 2}
            aria-label="Повернуть тайл" title="Следующий допустимый поворот"><RotateCw size={20} /></Button>
          <MoveButtons meeple={false} onCancel={cancelPreview} onConfirm={confirmPreview} />
        </>
      ) : drawnTile && (
        <>
          <div className={styles.tilePreview} data-camera-occluder-child>
            <ProceduralTile id={drawnTile.id} geometrySeed={drawnTile.geometrySeed} size={112} />
          </div>
          <span>Выберите место</span>
        </>
      )}
    </section>
  );
}
