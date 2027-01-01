// Черновик пресета, сохранённый снимок и ошибка проверки полного набора параметров.
import { useCallback, useMemo, useState } from 'react';
import { paramsDiffer } from './paramsDiffer';

export function usePreset<T>(
  defaults: T,
  parse: (input: unknown) => { params: T },
) {
  const [{ params, error }, setDraft] = useState({ params: defaults, error: '' });
  const [savedParams, onSaved] = useState(defaults);

  const update = useCallback((edit: (previous: T) => T) => {
    setDraft(previous => {
      try {
        return { params: parse(edit(previous.params)).params, error: '' };
      } catch (error) {
        return { params: previous.params, error: error instanceof Error ? error.message : String(error) };
      }
    });
  }, [parse]);

  const dirty = useMemo(() => paramsDiffer(params, savedParams), [params, savedParams]);
  return {
    params, savedParams, error, dirty, update, onSaved,
    onLoad: (next: T) => update(() => next),
    onRevert: () => update(() => savedParams),
    onResetDefaults: () => update(() => defaults),
  };
}
