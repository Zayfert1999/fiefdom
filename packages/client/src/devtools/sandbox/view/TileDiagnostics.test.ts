/** Проверка JSON-отчёта тайла с вложенными коллекциями. */
import { expect, it } from 'vitest';
import { serializeTileDiagnostics } from './TileDiagnostics';

it('сохраняет споты, наборы и числовые массивы', () => {
  const report = { audit: { spots: new Map([['road', { x: 2 }]]) }, ids: new Set(['road']), indices: new Uint32Array([0, 1, 2]) };
  expect(JSON.parse(serializeTileDiagnostics(report))).toEqual({
    audit: { spots: [['road', { x: 2 }]] }, ids: ['road'], indices: [0, 1, 2],
  });
});
