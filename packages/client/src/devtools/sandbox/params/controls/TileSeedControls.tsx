/** Временно подменяет зерно экземпляра в диагностическом предпросмотре. */
import { FIELD_BG, FIELD_BORDER, ResetButton, TEXT } from './base';

interface TileSeedControlsProps {
  originalSeed: string;
  previewSeed: string;
  onPreviewSeedChange: (value: string) => void;
  onRandomize: () => void;
  onReset: () => void;
}

export function TileSeedControls({ originalSeed, previewSeed, onPreviewSeedChange, onRandomize, onReset }: TileSeedControlsProps) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ color: TEXT, fontSize: 11.5 }}>Текущее зерно <b>{previewSeed.trim() || originalSeed}</b></div>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, color: TEXT, fontSize: 12 }}>
        Временное зерно
        <input type="text" value={previewSeed} placeholder={originalSeed} onChange={event => onPreviewSeedChange(event.target.value)}
          style={{ flex: 1, minWidth: 0, background: FIELD_BG, color: TEXT, border: FIELD_BORDER, borderRadius: 4, padding: 4 }} />
      </label>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        <ResetButton onClick={onRandomize} label="🎲 Подобрать" />
        <ResetButton onClick={onReset} label="Вернуть исходное зерно" />
      </div>
    </div>
  );
}
