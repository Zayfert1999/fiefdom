// packages/client/src/devtools/sandbox/params/controls/base.tsx
// Базовые контролы панелей параметров: числовое поле, чекбокс, выпадающий список, кнопка сброса.
import { useState } from 'react';

// ============================================
// 🎨 СТИЛИ
// ============================================
export const TEXT = 'var(--ui-text-muted)';
export const MUTED = 'var(--ui-text-muted)';
export const FIELD_BG = 'var(--ui-background)';
export const FIELD_BORDER = '1px solid var(--ui-border)';

export const numberInputStyle = {
  width: 64,
  background: FIELD_BG,
  color: 'var(--ui-text)',
  border: FIELD_BORDER,
  borderRadius: 4,
  padding: '2px 4px',
  fontSize: 12,
} as const;

// ============================================
// 🧱 БАЗОВЫЕ КОНТРОЛЫ
// ============================================

interface ParamNumberProps {
  label: string;
  value: number;
  onChange: (value: number) => void;
  hint?: string;
  disabled?: boolean;
}

/** Черновик ввода применяется только после завершения редактирования. */
export const ParamNumber = ({ label, value, onChange, hint, disabled }: ParamNumberProps) => {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label title={hint} style={{ display: 'flex', justifyContent: 'space-between', color: TEXT }}>
      <span>{label}</span>
      <input type="number" step="any" value={draft ?? value} disabled={disabled}
        style={numberInputStyle} onChange={event => setDraft(event.currentTarget.value)}
        onBlur={event => {
          const raw = event.currentTarget.value;
          if (raw.trim() && Number.isFinite(Number(raw)) && Number(raw) !== value) onChange(Number(raw));
          setDraft(null);
        }}
        onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
    </label>
  );
};

interface ParamCheckboxProps {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  hint?: string;
  disabled?: boolean;
}

export const ParamCheckbox = ({ label, checked, onChange, hint, disabled = false }: ParamCheckboxProps) => (
  <label
    title={hint}
    style={{
      display: 'flex', flexDirection: 'column', gap: 2, fontSize: 12, color: TEXT,
      cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.4 : 1,
    }}
  >
    <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      {label}
    </span>
    {hint && <span style={{ fontSize: 10.5, color: MUTED, lineHeight: 1.3, paddingLeft: 20 }}>{hint}</span>}
  </label>
);

interface ParamSelectProps<T extends string> {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (value: T) => void;
  hint?: string;
  disabled?: boolean;
}

export function ParamSelect<T extends string>({
  label, value, options, onChange, hint, disabled = false,
}: ParamSelectProps<T>) {
  return (
    <label
      title={hint}
      style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 12, color: TEXT, opacity: disabled ? 0.4 : 1 }}
    >
      <span>{label}</span>
      <select
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value as T)}
        style={{ background: FIELD_BG, color: 'var(--ui-text)', border: FIELD_BORDER, borderRadius: 4, padding: '4px 6px', fontSize: 12 }}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
      {hint && <span style={{ fontSize: 10.5, color: MUTED, lineHeight: 1.3 }}>{hint}</span>}
    </label>
  );
}

export const ResetButton = ({ onClick, label }: { onClick: () => void; label: string }) => (
  <button
    type="button"
    onClick={onClick}
    style={{
      background: FIELD_BG, color: 'var(--ui-text)', border: FIELD_BORDER, borderRadius: 4,
      padding: '4px 8px', fontSize: 12, cursor: 'pointer',
    }}
  >
    {label}
  </button>
);
