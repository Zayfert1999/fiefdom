/** Палитра профиля и участников локальной партии из общих игровых цветов. */
import { AVAILABLE_COLORS } from '@fiefdom/shared/game/constants';
import { Check } from 'lucide-react';
import { Button } from './Button';
import styles from './designSystem.module.css';

const colorNames = ["Синий", "Красный", "Жёлтый", "Зелёный", "Фиолетовый"];

export function ColorPicker({ value, onChange, taken = [] }: {
  value: string;
  onChange: (color: string) => void;
  taken?: string[];
}) {
  return (
    <div className={styles.swatches}>
      {AVAILABLE_COLORS.map((color, index) => (
        <Button key={color} aria-pressed={value === color} aria-label={colorNames[index]}
          disabled={taken.includes(color)} onClick={() => onChange(color)}>
          <i aria-hidden="true" style={{ backgroundColor: color }}>{value === color && <Check size={16} strokeWidth={1.5} />}</i>
        </Button>
      ))}
    </div>
  );
}
