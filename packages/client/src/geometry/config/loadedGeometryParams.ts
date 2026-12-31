// 📂 ЗАГРУЖЕННЫЕ ПАРАМЕТРЫ ГЕОМЕТРИИ
// Читает и проверяет полный geometryParams.json. Это «истина по умолчанию» для игры, песочницы и тестов.
//
// HMR: модуль принимает собственные обновления и не проталкивает их
// выше. Когда песочница пишет файл на диск, страница не перезагружается,
// а состояние песочницы остаётся источником правды до перезагрузки.
import rawParams from './geometryConfig';
import { parseGeometryParams, type GeometryParams } from './geometryParams';

// В релизе пресет неизменяем. Стенд разработки меняет вложенные параметры на месте.
function freezePreset(value: unknown): void {
    if (!value || typeof value !== 'object') return;
    for (const child of Object.values(value)) freezePreset(child);
    Object.freeze(value);
}

export const GEOMETRY_PARAMS: Readonly<GeometryParams> = parseGeometryParams(rawParams).params;
if (import.meta.env.PROD) freezePreset(GEOMETRY_PARAMS);

/** Путь файла относительно packages/client (для подсказок в интерфейсе) */
export const GEOMETRY_PARAMS_FILE = 'src/geometry/config/geometryParams.json';

if (import.meta.hot) {
    import.meta.hot.accept();
}
