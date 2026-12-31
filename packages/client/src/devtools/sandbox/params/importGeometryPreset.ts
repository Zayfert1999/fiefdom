/** Сохраняет возможность открыть экспорт Geometry Lab до смены тесселяции. */
import { configRecord } from '@/configValidation';
import { parseGeometryParams } from '@/geometry/config/geometryParams';

const obsolete = ['lineDensity', 'lineSubdivideThreshold', 'subdivideBoundaryEdges', 'minRingPoints', 'minLinePoints'];

export function importGeometryPreset(raw: unknown) {
  if (!configRecord(raw) || !configRecord(raw.tessellation)) return parseGeometryParams(raw);
  const tessellation = { ...raw.tessellation };
  const ignored = obsolete.filter(key => Object.prototype.hasOwnProperty.call(tessellation, key));
  for (const key of ignored) delete tessellation[key];
  const result = parseGeometryParams({ ...raw, tessellation });
  if (ignored.length) result.warnings.push('Пропущены устаревшие поля тесселяции — ' + ignored.join(', '));
  return result;
}
