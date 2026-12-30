/** Постобработка доски в существующем WebGL-контексте и цикле кадров R3F. */
import { useLayoutEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { AlwaysDepth, GLSL3, HalfFloatType, Vector2, WebGLRenderTarget, type Camera, type Light, type Material,
  type Object3D, type Scene, type WebGLRenderer } from 'three';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { N8AOPass } from 'n8ao';
import { TILE_SIZE } from '@fiefdom/shared/game/constants';
import { logger } from '@/utils/logger';
import type { AOQuality, RenderParams } from '../config/renderParams';

type Settings = RenderParams['ambientOcclusion'];
export interface BoardAOProps {
  settings: Settings;
  profile: Settings['desktop'];
  mask: boolean;
}

// Этот слой используется только на время рендера. Пикинг и обычный рендер
// получают исходные слои объектов, включая весь кадр при выключенном N8AO.
const OVERLAY_LAYER = 1 << 30;

function isOverlayMaterial(material: Material | Material[] | undefined) {
  const isOverlay = (entry: Material) => entry.transparent || !entry.toneMapped;
  return Array.isArray(material) ? material.every(isOverlay) : material && isOverlay(material);
}

class BoardAOPass extends N8AOPass {
  override dispose() {
    // Унаследованный Pass проверяет instanceof, а Vite может загрузить
    // классы Three для него из отдельного модуля. Освобождаем ресурс напрямую.
    this.beautyRenderTarget.dispose();
    this.writeTargetInternal.dispose();
    this.readTargetInternal.dispose();
    this.accumulationRenderTarget.dispose();
    this.depthDownsampleTarget?.dispose();
    this.transparencyRenderTargetDWFalse?.dispose();
    this.transparencyRenderTargetDWTrue?.dispose();
    this.bluenoise.dispose();
    this.accumulationQuad.dispose();
    this.depthDownsampleQuad?.dispose();
    this.depthCopyPass?.dispose();
    this.effectShaderQuad.dispose();
    this.poissonBlurQuad.dispose();
    this.standardDenoiseMaterial?.dispose();
    this.neuralDenoiseMaterial?.dispose();
    this.effectCompositerQuad.dispose();
    super.dispose();
  }
}

function createPipeline(gl: WebGLRenderer, scene: Scene, camera: Camera) {
  const context = gl.getContext() as WebGL2RenderingContext;
  if (!context.getExtension('EXT_color_buffer_float') || !context.getContextAttributes()?.depth) {
    throw new Error('Для N8AO необходимы float render targets и буфер глубины');
  }
  const ao = new BoardAOPass(scene, camera, 2, 2);
  ao.renderToScreen = false;
  ao.autoDetectTransparency = false;
  ao.configuration.transparencyAware = false;
  ao.configuration.gammaCorrection = false;
  // Сцена может анимироваться при неподвижной камере.
  ao.configuration.accumulate = false;
  const contextSamples = Number(context.getParameter(context.SAMPLES));
  const colorSamples: Int32Array = context.getInternalformatParameter(context.RENDERBUFFER, context.RGBA16F, context.SAMPLES);
  const depthSamples: Int32Array = context.getInternalformatParameter(context.RENDERBUFFER, context.DEPTH_COMPONENT24, context.SAMPLES);
  ao.beautyRenderTarget.samples = Array.from(colorSamples).find(n => n <= contextSamples && depthSamples.includes(n)) ?? 0;
  if (contextSamples > 0 && ao.beautyRenderTarget.samples === 0) {
    ao.dispose();
    throw new Error('N8AO не может сохранить сглаживание на этом GPU');
  }

  const combined = new WebGLRenderTarget(2, 2, { type: HalfFloatType, depthBuffer: false });
  const output = new OutputPass();
  output.renderToScreen = true;
  // Выходной проход преобразует цвет один раз и переносит глубину, чтобы
  // отдельно нарисованные указатели скрывались за обычными объектами.
  output.material.uniforms.tBoardDepth = { value: ao.beautyRenderTarget.depthTexture };
  output.material.uniforms.uAOMask = { value: false };
  output.material.depthTest = true;
  output.material.depthFunc = AlwaysDepth;
  output.material.glslVersion = GLSL3;
  output.material.vertexShader = output.material.vertexShader.replace(/attribute /g, 'in ').replace('varying ', 'out ');
  output.material.fragmentShader = output.material.fragmentShader
    .replace(/gl_FragColor/g, 'boardOutputColor')
    .replace(/texture2D\(/g, 'texture(')
    .replace('varying vec2 vUv;', 'in vec2 vUv;\nout vec4 boardOutputColor;')
    .replace('uniform sampler2D tDiffuse;', 'uniform sampler2D tDiffuse;\nuniform highp sampler2D tBoardDepth;\nuniform bool uAOMask;')
    .replace('void main() {', 'void main() {\n gl_FragDepth = texture(tBoardDepth, vUv).r;')
    .replace('// tone mapping', 'if (!uAOMask && gl_FragDepth < 1.0) {')
    .replace('// color space', '}');

  const size = new Vector2();
  const previousSize = new Vector2();
  const masks = new Map<Object3D, number>();
  const overlays: Object3D[] = [];
  let quality: AOQuality | undefined;
  let neuralDenoise: boolean | undefined;
  let shaderError: string | null = null;

  function collect(object: Object3D, parentOverlay: boolean) {
    if (!object.visible) return;
    const overlay = parentOverlay || object.userData.boardAOOverlay === true;
    if (camera.layers.test(object.layers)) {
      if ((object as Light).isLight) {
        masks.set(object, object.layers.mask);
        object.layers.mask |= OVERLAY_LAYER;
      } else if (overlay || isOverlayMaterial((object as Object3D & { material?: Material | Material[] }).material)) {
        masks.set(object, object.layers.mask);
        object.layers.mask = OVERLAY_LAYER;
        overlays.push(object);
      }
    }
    for (const child of object.children) collect(child, overlay);
  }

  return {
    render({ settings, profile, mask }: BoardAOProps) {
      if (quality !== profile.quality || neuralDenoise !== settings.neuralDenoise) {
        quality = profile.quality;
        neuralDenoise = settings.neuralDenoise;
        ao.setQualityMode(quality);
        ao.configuration.neuralDenoise = neuralDenoise;
      }
      ao.configuration.halfRes = profile.halfRes && !settings.neuralDenoise;
      ao.configuration.aoRadius = TILE_SIZE * settings.radiusTileRatio;
      ao.configuration.intensity = settings.intensity;
      ao.configuration.screenSpaceRadius = settings.screenSpaceRadius;
      ao.setDisplayMode(mask ? 'AO' : 'Combined');
      output.material.uniforms.uAOMask.value = mask;
      gl.getDrawingBufferSize(size);
      size.set(Math.max(size.x, 2), Math.max(size.y, 2));
      if (!size.equals(previousSize)) {
        previousSize.copy(size);
        ao.setSize(size.x, size.y);
        combined.setSize(size.x, size.y);
      }

      const { autoClear, debug, info, shadowMap, xr } = gl;
      const target = gl.getRenderTarget();
      const { autoUpdate, needsUpdate, render: renderShadows } = shadowMap;
      const { autoReset } = info;
      const { onShaderError: previousShaderError } = debug;
      const xrEnabled = xr.enabled;
      const layers = camera.layers.mask;
      const background = scene.background;
      shaderError = null;
      info.reset();
      info.autoReset = false;
      debug.onShaderError = (context, program, vertex, fragment) => {
        shaderError = [context.getProgramInfoLog(program), context.getShaderInfoLog(vertex),
          context.getShaderInfoLog(fragment)].filter(Boolean).join('\n') || 'Ошибка компиляции шейдера';
        previousShaderError?.(context, program, vertex, fragment);
      };
      try {
        collect(scene, false);
        // Слой AO не влияет на кастеры карты теней: при её построении
        // движок видит исходные маски, в том числе у кастеров тайла примерки.
        shadowMap.render = (...args) => {
          for (const object of overlays) object.layers.mask = masks.get(object)!;
          try {
            renderShadows.apply(shadowMap, args);
          } finally {
            for (const object of overlays) object.layers.mask = OVERLAY_LAYER;
          }
        };
        ao.render(gl, combined);
        shadowMap.render = renderShadows;
        output.render(gl, combined, combined, 0, false);
        if (overlays.length && !mask) {
          camera.layers.mask = OVERLAY_LAYER;
          scene.background = null;
          gl.autoClear = false;
          shadowMap.autoUpdate = false;
          shadowMap.needsUpdate = false;
          gl.render(scene, camera);
        }
        if (shaderError) throw new Error(shaderError);
        if (gl.getContext().isContextLost()) throw new Error('Потерян контекст во время N8AO');
      } finally {
        for (const [object, objectMask] of masks) object.layers.mask = objectMask;
        masks.clear();
        overlays.length = 0;
        camera.layers.mask = layers;
        scene.background = background;
        gl.autoClear = autoClear;
        gl.setRenderTarget(target);
        shadowMap.autoUpdate = autoUpdate;
        shadowMap.render = renderShadows;
        // Запрос на обновление использован первым проходом доски.
        if (shaderError) shadowMap.needsUpdate = needsUpdate;
        info.autoReset = autoReset;
        debug.onShaderError = previousShaderError;
        xr.enabled = xrEnabled;
      }
    },
    dispose() {
      ao.dispose();
      combined.dispose();
      output.dispose();
    },
  };
}

/** Монтируется только при включённом AO. Положительный приоритет замещает штатную отрисовку R3F. */
export function BoardAmbientOcclusion(props: BoardAOProps) {
  const invalidate = useThree(state => state.invalidate);
  const pipeline = useRef<ReturnType<typeof createPipeline> | null>(null);
  const failed = useRef(false);
  const activeCamera = useRef<Camera | null>(null);
  const activeScene = useRef<Scene | null>(null);
  useLayoutEffect(() => () => {
    pipeline.current?.dispose();
    pipeline.current = null;
  }, []);
  useLayoutEffect(() => { invalidate(); }, [invalidate, props.settings, props.profile, props.mask]);
  useFrame(({ gl, scene, camera }) => {
    if (gl.getContext().isContextLost()) return;
    if (!failed.current) {
      try {
        if (!pipeline.current || activeCamera.current !== camera || activeScene.current !== scene) {
          pipeline.current?.dispose();
          pipeline.current = null;
          pipeline.current = createPipeline(gl, scene, camera);
          activeCamera.current = camera;
          activeScene.current = scene;
        }
        pipeline.current.render(props);
        return;
      } catch (error) {
        pipeline.current?.dispose();
        pipeline.current = null;
        failed.current = !gl.getContext().isContextLost();
        if (!failed.current) return;
        logger.warn('renderer', 'board-ao-fallback', 'N8AO недоступен. Включена прямая отрисовка доски', { error });
      }
    }
    gl.render(scene, camera);
  }, 1);
  return null;
}
