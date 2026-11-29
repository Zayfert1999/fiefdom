import { useMemo, useState, type ReactNode } from 'react';
import { RenderProfileContext, type RenderProfile } from './renderProfile';

export function RenderProfileProvider({ children }: { children: ReactNode }) {
  const [profile, setProfile] = useState<RenderProfile>(
    () => new URLSearchParams(window.location.search).get('renderProfile') === 'classic' ? 'classic' : 'painterly'
  );
  const context = useMemo(() => ({
    profile,
    toggle: () => setProfile((current) => current === 'painterly' ? 'classic' : 'painterly'),
  }), [profile]);

  return <RenderProfileContext.Provider value={context}>{children}</RenderProfileContext.Provider>;
}
