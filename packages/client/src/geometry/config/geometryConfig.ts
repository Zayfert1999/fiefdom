/** Граница HMR для общего JSON геометрии. При сохранении из песочницы её текущая копия остаётся активной. */
import geometryConfig from './geometryParams.json';

if (import.meta.hot) import.meta.hot.accept();

export default geometryConfig;
