/** Сравнивает матрицу с фактическим float32-буфером инстансов Three. */
import type { InstancedMesh, Matrix4 } from 'three';

export function writeShadowInstanceMatrix(mesh: InstancedMesh, index: number, matrix: Matrix4): boolean {
  const { array } = mesh.instanceMatrix;
  const offset = index * 16;
  if (matrix.elements.every((value, i) => Math.fround(value) === array[offset + i])) return false;
  mesh.setMatrixAt(index, matrix);
  return true;
}
