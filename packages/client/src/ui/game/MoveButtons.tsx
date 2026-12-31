/** Общие кнопки хода. Игровые эффекты привязаны к изменениям состояния. */
import { useTranslation } from 'react-i18next';
import { Undo2, Check } from 'lucide-react';
import { Button } from '../common/Button';

export function MoveButtons({ unitAction = false, confirmLabel, onCancel, onConfirm }: {
  unitAction?: boolean;
  confirmLabel: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation();
  return <>
    <Button data-game-action={unitAction ? '' : undefined} onClick={onCancel} title={unitAction ? t("game.backToTile") : t("common.cancel")} aria-label={unitAction ? t("game.backToTile") : t("common.cancel")}><Undo2 size={20} />{unitAction && <span>{t("game.backToTile")}</span>}</Button>
    <Button data-game-action variant="primary" onClick={event => {
      if (event.detail <= 1) onConfirm();
    }}><Check size={20} />{confirmLabel}</Button>
  </>;
}
