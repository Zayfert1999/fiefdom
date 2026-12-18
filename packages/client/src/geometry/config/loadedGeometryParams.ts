// packages/client/src/geometry/config/loadedGeometryParams.ts
// ============================================
// 📂 ЗАГРУЖЕННЫЕ ПАРАМЕТРЫ ГЕОМЕТРИИ
// ============================================
// Читает и проверяет полный geometryParams.json. Это «истина по умолчанию» для игры, песочницы и тестов.
//
// HMR: модуль принимает собственные обновления и не проталкивает их
// выше. Когда песочница пишет файл на диск, страница не перезагружается,
// а состояние песочницы остаётся источником правды до перезагрузки.
// ============================================
import rawParams from './geometryConfig';
import { parseGeometryParams, type GeometryParams } from './geometryParams';

export const GEOMETRY_PARAMS: Readonly<GeometryParams> = parseGeometryParams(rawParams).params;

/** Путь файла относительно packages/client (для подсказок в интерфейсе) */
export const GEOMETRY_PARAMS_FILE = 'src/geometry/config/geometryParams.json';

if (import.meta.hot) {
    import.meta.hot.accept();
}
