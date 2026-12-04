/** Трёхмерная модель щита из общего графического контура. */
import { memo, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { useFrame } from '@react-three/fiber';
import { SHIELD_ARTWORK, SHIELD_INSET, SHIELD_RIM, type ShieldOutline } from '@/theme/shieldArtwork';
import { CAMERA_PRESET } from '../../camera/cameraPreset';

const WORLD_WIDTH = 15;
const MIN_SCREEN_WIDTH = 10;
const MAX_SCALE = 2.5;
const EDGE_DEPTH = 1.5;
const BEVEL_SIZE = 0.4;
const FACE_RECESS = 0.25;
const FACE_RIDGE = 0.5;
const CURVE_SEGMENTS = 6;

function makeShape({ inset, top, shoulderInset, shoulder, curve, tip }: ShieldOutline, reverse = false): THREE.Shape {
  const scale = WORLD_WIDTH / SHIELD_ARTWORK.width;
  const x = (coordinate: number) => (coordinate * scale - WORLD_WIDTH / 2) * (reverse ? -1 : 1);
  const y = (coordinate: number) => (SHIELD_ARTWORK.height - coordinate) * scale;
  const right = SHIELD_ARTWORK.width - inset;
  const rightShoulder = SHIELD_ARTWORK.width - shoulderInset;

  const shape = new THREE.Shape();
  shape.moveTo(x(inset), y(top));
  shape.lineTo(x(right), y(top));
  shape.lineTo(x(rightShoulder), y(shoulder));
  shape.quadraticCurveTo(x(rightShoulder), y(curve), 0, y(tip));
  shape.quadraticCurveTo(x(shoulderInset), y(curve), x(shoulderInset), y(shoulder));
  shape.closePath();
  return shape;
}

function paintGeometry(geometry: THREE.BufferGeometry, front: string, edge?: string): void {
  const count = geometry.getAttribute('position').count;
  const frontColor = new THREE.Color(front);
  const edgeColor = new THREE.Color(edge ?? front);
  const positions = geometry.getAttribute('position');
  const sideOffset = geometry.groups.find((group) => group.materialIndex === 1)?.start ?? count;
  const colors = new Float32Array(count * 3);
  for (let vertex = 0; vertex < count; vertex++) {
    const frontBevel = positions.getZ(vertex) > EDGE_DEPTH;
    (vertex < sideOffset || frontBevel ? frontColor : edgeColor).toArray(colors, vertex * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

function makeFacePanels(): THREE.BufferGeometry[] {
  const outline = makeShape(SHIELD_INSET).getPoints(CURVE_SEGMENTS).filter((point) => point.x >= 0);
  const top = outline[0];
  const halfWidth = top.x;
  const half = [new THREE.Vector2(0, top.y), ...outline];

  return [-1, 1].map((side) => {
    const shape = new THREE.Shape(half.map(({ x, y }) => new THREE.Vector2(side * x, y)));
    const flat = new THREE.ShapeGeometry(shape);
    const panel = flat.toNonIndexed();
    flat.dispose();

    const positions = panel.getAttribute('position');
    for (let i = 0; i < positions.count; i++) {
      const rise = FACE_RIDGE * (1 - Math.abs(positions.getX(i)) / halfWidth);
      positions.setZ(i, EDGE_DEPTH - FACE_RECESS + rise);
    }
    panel.computeVertexNormals();
    paintGeometry(panel, SHIELD_ARTWORK.face);
    return panel;
  });
}

/** One buffer and one diffuse material for every shield on this board. */
function createShieldResources() {
  const rimShape = makeShape(SHIELD_RIM);
  rimShape.holes.push(makeShape(SHIELD_INSET, true));
  const rim = new THREE.ExtrudeGeometry(rimShape, {
    curveSegments: CURVE_SEGMENTS,
    depth: EDGE_DEPTH,
    bevelThickness: BEVEL_SIZE,
    bevelSize: BEVEL_SIZE,
    bevelSegments: 1,
  });
  paintGeometry(rim, SHIELD_ARTWORK.rim, SHIELD_ARTWORK.edge);

  const panels = makeFacePanels();
  const geometry = mergeGeometries([rim, ...panels])!;
  rim.dispose();
  for (const panel of panels) panel.dispose();
  return {
    geometry,
    material: new THREE.MeshLambertMaterial({ vertexColors: true, toneMapped: false }),
  };
}

export type ShieldResources = ReturnType<typeof createShieldResources>;

export function useShieldResources(): ShieldResources {
  const resources = useMemo(() => createShieldResources(), []);
  useEffect(() => () => {
    resources.geometry.dispose();
    resources.material.dispose();
  }, [resources]);
  return resources;
}

const noRaycast: THREE.Mesh['raycast'] = () => undefined;
const cameraRotation = new THREE.Quaternion();
const parentRotation = new THREE.Quaternion();
const southFacing = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.45, 0, 0));
const cameraLean = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.14, 0, 0));
const viewPosition = new THREE.Vector3();

export const ShieldFigure = memo(({ resources }: { resources: ShieldResources }) => {
  const marker = useRef<THREE.Mesh>(null);

  useFrame(({ camera, size }) => {
    const mesh = marker.current;
    if (!mesh?.parent) return;

    camera.getWorldQuaternion(cameraRotation).multiply(cameraLean);
    mesh.parent.getWorldQuaternion(parentRotation).invert();
    const facing = CAMERA_PRESET.shieldsFaceCamera ? cameraRotation : southFacing;
    mesh.quaternion.multiplyQuaternions(parentRotation, facing);

    if (camera instanceof THREE.PerspectiveCamera && size.height > 0) {
      const depth = -mesh.getWorldPosition(viewPosition).applyMatrix4(camera.matrixWorldInverse).z;
      const pixelsPerUnit = camera.projectionMatrix.elements[5] * size.height / (2 * Math.max(depth, camera.near));
      const scale = THREE.MathUtils.clamp(MIN_SCREEN_WIDTH / (WORLD_WIDTH * pixelsPerUnit), 1, MAX_SCALE);
      mesh.scale.setScalar(scale);
    }
  });

  return <mesh name="shield-marker" ref={marker} {...resources} raycast={noRaycast} />;
});
ShieldFigure.displayName = 'ShieldFigure';
