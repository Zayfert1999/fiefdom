/** Ориентирует общий меш щита по камере и задаёт масштаб кадра или игровой доски. */
import { MathUtils, Euler, PerspectiveCamera, Quaternion, Vector3, type Camera, type Object3D } from 'three';
import { modelWorldScale, scaleToSize } from '@/geometry/modelSizing';
import { RENDER_PARAMS } from '../../config/renderParams';

const { minScreenWidth, maxScale } = RENDER_PARAMS.props.shields;
const cameraLean = new Quaternion().setFromEuler(new Euler(0.14, 0, 0));
const facing = new Quaternion();
const parentInverse = new Quaternion();
const viewPosition = new Vector3();

export function updateShieldTransform(
  mesh: Object3D, camera: Camera, viewportHeight: number, modelWidth: number, thumbnail: boolean,
): void {
  if (!mesh.parent) return;
  // Мировое вращение меша равно вращению камеры. Инверсия родителя
  // устраняет поворот тайла вокруг Y, сохраняя исходную точку привязки щита.
  camera.getWorldQuaternion(facing);
  if (!thumbnail) facing.multiply(cameraLean);
  mesh.parent.getWorldQuaternion(parentInverse).invert();
  mesh.quaternion.multiplyQuaternions(parentInverse, facing);

  let multiplier = 1;
  if (!thumbnail && camera instanceof PerspectiveCamera && viewportHeight > 0) {
    const depth = -mesh.getWorldPosition(viewPosition).applyMatrix4(camera.matrixWorldInverse).z;
    const pixelsPerUnit = camera.projectionMatrix.elements[5] * viewportHeight / (2 * Math.max(depth, camera.near));
    multiplier = MathUtils.clamp(scaleToSize(minScreenWidth, modelWorldScale(modelWidth) * pixelsPerUnit), 1, maxScale);
  }
  // Явно сбрасываем адаптивный множитель при переходе к виду сверху.
  mesh.scale.setScalar(modelWorldScale(multiplier));
}
