// packages/client/src/sandbox/params/controls/TileOverrideControls.tsx
// Управляет зерном предпросмотра и профилями шума конкретного шаблона.
import { memo } from 'react';
import { TEXT, MUTED, FIELD_BG, FIELD_BORDER, ParamSelect, ResetButton } from './base';
import type {
  NoiseByType, ShieldAnchor,
} from '@/geometry/index.ts';
import type { TileParamOverride } from '@/geometry/config/geometryParams';
import { NoiseByTypeControls } from './NoiseByTypeControls';

// ============================================
// 📌 НАСТРОЙКИ КОНКРЕТНОГО ТАЙЛА
// ============================================

const SHIELD_ANCHOR_OPTIONS: ReadonlyArray<{ value: ShieldAnchor | 'auto'; label: string }> = [
  { value: 'auto', label: 'Автоматически' },
  { value: 'NW', label: 'Угол: северо-запад' },
  { value: 'NE', label: 'Угол: северо-восток' },
  { value: 'SE', label: 'Угол: юго-восток' },
  { value: 'SW', label: 'Угол: юго-запад' },
  { value: 'N', label: 'Сторона: север' },
  { value: 'E', label: 'Сторона: восток' },
  { value: 'S', label: 'Сторона: юг' },
  { value: 'W', label: 'Сторона: запад' },
];

interface TileOverrideControlsProps {
  override?: TileParamOverride;
  /** У тайла есть город со щитом */
  hasShield: boolean;
  onShieldAnchor: (anchor: ShieldAnchor | undefined) => void;
  /** Явное зерно выбранного экземпляра. */
  previewSeed: string;
  onPreviewSeedChange: (value: string) => void;
  /** Сколько тайлов в файле имеют свои настройки */
  overriddenCount: number;
  onRandomize: () => void;
  onPin: () => void;
  onClear: () => void;
  noiseByType: NoiseByType;
  onNoiseByType: (next: NoiseByType) => void;
  noiseEnabled: boolean;
}

/** Закрепление seed за тайлом: «этот тайл вышел некрасивым — берём другой seed» */
export const TileOverrideControls = memo(({
  override,
  hasShield,
  onShieldAnchor,
  previewSeed,
  onPreviewSeedChange,
  overriddenCount,
  onRandomize,
  onPin,
  onClear,
  noiseByType,
  onNoiseByType,
  noiseEnabled,
}: TileOverrideControlsProps) => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
    <div style={{ fontSize: 11.5, color: TEXT, lineHeight: 1.4 }}>
      Зерно шаблона:{' '}
      <b style={{ color: override?.seed ? '#86efac' : MUTED }}>{override?.seed ?? 'по зерну экземпляра'}</b>
      <br />
      Тайлов с настройками в файле: {overriddenCount}
    </div>
    <label style={{ display: 'flex', alignItems: 'center', gap: 8, color: TEXT, fontSize: 12 }}>
      Зерно экземпляра
      <input type="text" value={previewSeed} onChange={event => onPreviewSeedChange(event.target.value)}
        style={{ flex: 1, minWidth: 0, background: FIELD_BG, color: TEXT, border: FIELD_BORDER, borderRadius: 4, padding: 4 }} />
    </label>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
      <ResetButton onClick={onRandomize} label="🎲 Подобрать" />
      <button
        type="button"
        onClick={onPin}
        disabled={previewSeed.trim() === ''}
        style={{
          background: FIELD_BG, color: '#e5e7eb', border: FIELD_BORDER, borderRadius: 4,
          padding: '4px 8px', fontSize: 12, cursor: previewSeed.trim() === '' ? 'default' : 'pointer',
          opacity: previewSeed.trim() === '' ? 0.45 : 1,
        }}
      >
        📌 Закрепить для шаблона
      </button>
      {override?.seed && <ResetButton onClick={onClear} label="✖ Снять seed" />}
    </div>
    {hasShield && (
      <ParamSelect
        label="Привязка щита"
        value={override?.shieldAnchor ?? 'auto'}
        options={SHIELD_ANCHOR_OPTIONS}
        hint="По умолчанию щит выбирает угол сам. Заданный угол выполняется даже вплотную к мипле (аудит предупредит о перекрытии)."
        onChange={(v) => onShieldAnchor(v === 'auto' ? undefined : v)}
      />
    )}
    <NoiseByTypeControls byType={override?.noiseByType ?? {}} base={noiseByType}
      onChange={onNoiseByType} disabled={!noiseEnabled} />
  </div>
));
TileOverrideControls.displayName = 'TileOverrideControls';
