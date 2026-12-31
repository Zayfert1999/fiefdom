/** Рисует отпечаток юнита прозрачным мешем, используя общий материал сцены. */
import { createContext, useContext, useLayoutEffect, useMemo, type ReactNode, type RefObject } from 'react';
import { BufferAttribute, BufferGeometry, Color, ShaderMaterial } from 'three';
import { RENDER_PARAMS, type RenderParams } from '../../config/renderParams';
import { getUnitFootprint } from './unitFootprint';
import { projectContactShadow, type ContactSurface } from './contactProjection';
import type { UnitVisual } from '../../props/meeple/MeepleModel';

type ContactConfig = RenderParams['unitContactShadows'];
const ContactContext = createContext<{ config: ContactConfig; material: ShaderMaterial } | null>(null);

export function UnitContactShadowMaterial({ config, children }: { config: ContactConfig; children: ReactNode }) {
  const { factor, units } = config.polygonOffset;
  const material = useMemo(() => new ShaderMaterial({
    transparent: true,
    toneMapped: false,
    depthTest: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: factor,
    polygonOffsetUnits: units,
    uniforms: { uColor: { value: new Color() }, uOpacity: { value: 0 }, uScale: { value: 1 } },
    vertexShader: `
      attribute vec2 shadowCoord;
      varying vec2 vShadowCoord;
      void main() {
        vShadowCoord = shadowCoord;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uScale;
      varying vec2 vShadowCoord;
      void main() {
        float radius = length(vShadowCoord) / uScale;
        if (radius >= 1.0) discard;
        gl_FragColor = vec4(uColor, uOpacity * (1.0 - smoothstep(0.0, 1.0, radius)));
        #include <colorspace_fragment>
      }
    `,
  }), [factor, units]);
  useLayoutEffect(() => () => material.dispose(), [material]);
  useLayoutEffect(() => { material.uniforms.uColor.value.set(config.color); }, [config.color, material]);
  const value = useMemo(() => ({ config, material }), [config, material]);
  return <ContactContext.Provider value={value}>{children}</ContactContext.Provider>;
}

interface Props {
  visual: UnitVisual;
  surface: ContactSurface | null;
  placement: { x: number; y: number; z: number };
  animation: RefObject<{ lift: number; opacity: number }>;
  temporary?: boolean;
}

const noRaycast = () => undefined;

export function UnitContactShadow({ visual, surface, placement, animation, temporary }: Props) {
  const context = useContext(ContactContext);
  const { widthScale, depthScale, liftScale, baseHeightRatio } = context?.config ?? RENDER_PARAMS.unitContactShadows;
  const enabled = context?.config.enabled;
  const { geometry: model, transform, yaw, loaded } = visual;
  const { x, y, z } = placement;
  const geometry = useMemo(() => {
    if (!enabled || !loaded || !surface) return null;
    const footprint = getUnitFootprint(model, transform, baseHeightRatio);
    if (!footprint) return null;
    const projection = projectContactShadow(surface, { x, y, z, yaw }, footprint, { widthScale, depthScale, liftScale });
    if (!projection) return null;
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(projection.positions, 3));
    geometry.setAttribute('shadowCoord', new BufferAttribute(projection.coordinates, 2));
    return geometry;
  }, [enabled, loaded, model, transform, yaw, surface, x, y, z, baseHeightRatio, widthScale, depthScale, liftScale]);
  useLayoutEffect(() => () => geometry?.dispose(), [geometry]);
  if (!geometry || !context) return null;
  const { config, material } = context;
  return <mesh name="unit-contact-shadow" geometry={geometry} material={material} dispose={null}
    castShadow={false} receiveShadow={false} renderOrder={-1} raycast={noRaycast} onBeforeRender={() => {
      const { lift, opacity } = animation.current;
      material.uniforms.uScale.value = 1 + (config.liftScale - 1) * lift;
      material.uniforms.uOpacity.value = config.opacity * (temporary ? config.temporaryOpacityFactor : opacity);
      material.uniformsNeedUpdate = true;
    }} />;
}
