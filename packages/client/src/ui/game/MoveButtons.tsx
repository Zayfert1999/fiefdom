/** Общие кнопки хода. Игровые эффекты привязаны к изменениям состояния. */
import { Undo2, Check } from 'lucide-react';
import { Button } from '../common/Button';

export function MoveButtons({ meeple, selected, onCancel, onConfirm }: {
  meeple: boolean;
  selected?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return <>
    <Button data-game-action={meeple ? '' : undefined} onClick={onCancel} title={meeple ? "К тайлу" : "Отмена"} aria-label={meeple ? "К тайлу" : "Отмена"}><Undo2 size={20} />{meeple && <span>К тайлу</span>}</Button>
    <Button data-game-action variant="primary" onClick={event => {
      if (event.detail <= 1) onConfirm();
    }}><Check size={20} />{meeple ? selected ? 'Поставить' : 'Без мипла' : 'Разместить'}</Button>
  </>;
}
