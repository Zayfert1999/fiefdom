/** Передаёт аварийные настройки только сцене текущей доски. */
import { createContext } from 'react';

export const BoardRenderProfile = createContext({ flagWind: true, completionHighlight: true });
