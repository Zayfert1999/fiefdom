/** Редактирование базового контура отдельного города в предпросмотре Geometry Lab. */
import { useState } from 'react';
import { cityDepthRange } from '@fiefdom/shared/content/cityDepth';
import type { TileDefinition } from '@fiefdom/shared/game/types';
import type { SandboxTileInstance } from '../../types';
import { ParamNumber, ParamSelect, ResetButton } from './base';

export function CityDepthControls({ tile, catalogTile, onChange }: {
  tile: SandboxTileInstance;
  catalogTile?: TileDefinition;
  onChange: (tileId: string, featureId: string, depth: number | undefined) => void;
}) {
  const [selected, setSelected] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const cities = tile.features.filter(feature => feature.type === 'city');
  const city = cities.find(feature => feature.id === selected) ?? cities[0];
  if (!city) return <p>На выбранном тайле нет города.</p>;
  const range = cityDepthRange(city, tile.features);
  if (!range || city.depth === undefined) return null;
  const [min, max] = range;
  const previousDepth = catalogTile?.features.find(feature => feature.id === city.id)?.depth;
  const save = async () => {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`${import.meta.env.BASE_URL}__base-city-depth`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tileId: tile.id, featureId: city.id, depth: city.depth, previousDepth }),
      });
      if (!response.ok) throw new Error((await response.json()).error ?? 'Не удалось сохранить глубину.');
      setNotice('Глубина сохранена в base.json.');
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Не удалось сохранить глубину.');
    } finally {
      setSaving(false);
    }
  };
  return <>
    <ParamSelect label="Городской регион" value={city.id} options={cities.map(({ id }) => ({ value: id, label: id }))}
      disabled={saving} onChange={id => { setSelected(id); setError(''); setNotice(''); }} />
    <ParamNumber key={city.id} label="Глубина контура" value={city.depth} disabled={min === max || saving}
      hint={min === max ? 'Город занимает весь тайл.' : `От ${min.toFixed(2)} до ${max.toFixed(2)} в единицах тайла.`}
      onChange={depth => {
        if (depth < min || depth > max) {
          setError('Глубина выходит за диапазон этой формы.');
          return;
        }
        setError('');
        setNotice('');
        onChange(tile.id, city.id, depth);
      }} />
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    <ResetButton label="Сбросить глубину региона" onClick={() => { setError(''); setNotice(''); onChange(tile.id, city.id, undefined); }} />
    {import.meta.env.DEV && <button type="button" disabled={saving || previousDepth === undefined || city.depth === previousDepth}
      onClick={() => { void save(); }}>Сохранить глубину в base.json</button>}
  </>;
}
