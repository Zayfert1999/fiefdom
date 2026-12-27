/** Общие кнопки хода. Игровые эффекты привязаны к изменениям состояния. */
import { Undo2, Check } from 'lucide-react';
import { Button } from '../common/Button';

export function MoveButtons({ unitAction = false, confirmLabel, onCancel, onConfirm }: {
  unitAction?: boolean;
  confirmLabel: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return <>
    <Button data-game-action={unitAction ? '' : undefined} onClick={onCancel} title={unitAction ? "К тайлу" : "Отмена"} aria-label={unitAction ? "К тайлу" : "Отмена"}><Undo2 size={20} />{unitAction && <span>К тайлу</span>}</Button>
    <Button data-game-action variant="primary" onClick={event => {
      if (event.detail <= 1) onConfirm();
    }}><Check size={20} />{confirmLabel}</Button>
  </>;
}
