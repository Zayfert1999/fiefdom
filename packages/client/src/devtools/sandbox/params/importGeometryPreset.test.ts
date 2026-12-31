/** Проверяет импорт старой тесселяции без ослабления проверки рабочего пресета. */
import { expect, it } from 'vitest';
import { GEOMETRY_PARAMS } from '@/geometry/config/loadedGeometryParams';
import { parseGeometryParams } from '@/geometry/config/geometryParams';
import { importGeometryPreset } from './importGeometryPreset';

it('отбрасывает только известные устаревшие поля при импорте', () => {
  const tessellation = { ...GEOMETRY_PARAMS.tessellation, lineDensity: 1, lineSubdivideThreshold: 4,
    subdivideBoundaryEdges: true, minRingPoints: 12, minLinePoints: 4 };
  const file = { ...GEOMETRY_PARAMS, tessellation };
  const imported = importGeometryPreset(file);
  expect(imported.params).toEqual(GEOMETRY_PARAMS);
  expect(imported.warnings).toHaveLength(1);
  expect(() => parseGeometryParams(file)).toThrow('lineDensity');
  expect(() => importGeometryPreset({ ...file, tessellation: { ...tessellation, typo: 4 } })).toThrow('typo');
});
