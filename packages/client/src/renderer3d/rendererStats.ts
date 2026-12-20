/** Считывает доступные счётчики Three.js для диагностического снимка. */
import type { Object3D, WebGLRenderer } from 'three';
import { cleanDiagnosticText, logger } from '@/utils/logger';
import { boardRecoveryIncident } from './board/boardRecovery';

export function contextStatus(event: Event) {
  return cleanDiagnosticText((event as WebGLContextEvent).statusMessage ?? '', 240);
}

export function reportFirstDraw(event: string, message: string): Pick<Object3D, 'onBeforeRender' | 'onAfterRender'> {
  const seen = new WeakSet<Object3D>();
  const first = new WeakMap<Object3D, { time: number; programs: number }>();
  const last = new WeakMap<WebGLRenderer, number>();
  return {
    onBeforeRender(this: Object3D, gl) {
      if (seen.has(this)) return;
      const time = performance.now();
      // Несколько домов или фрагментов подсветки могут впервые рисоваться в одном кадре.
      if (time - (last.get(gl) ?? -Infinity) < 250) {
        seen.add(this);
        return;
      }
      first.set(this, { time, programs: gl.info.programs?.length ?? 0 });
    },
    onAfterRender(this: Object3D, gl) {
      const start = first.get(this);
      if (!start || gl.getContext().isContextLost()) return;
      first.delete(this);
      seen.add(this);
      last.set(gl, start.time);
      const programs = gl.info.programs?.length ?? 0;
      logger.info('renderer', event, message, {
        fields: { programs, newPrograms: Math.max(0, programs - start.programs),
          cpuSubmitMs: Math.round((performance.now() - start.time) * 10) / 10 },
        incident: boardRecoveryIncident(),
      });
    },
  };
}

type WebGLContext = ReturnType<WebGLRenderer['getContext']>;
const webglInfo = new WeakMap<WebGLContext, ReturnType<typeof readWebGLInfo>>();

function readWebGLInfo(context: WebGLContext) {
  const attributes = context.getContextAttributes();
  const gpu = context.getExtension('WEBGL_debug_renderer_info');
  const parameter = (name: number) => cleanDiagnosticText(String(context.getParameter(name)), 160);
  return {
    msaa: attributes?.antialias ?? null,
    samples: attributes ? Number(context.getParameter(context.SAMPLES)) : null,
    webgl: parameter(context.VERSION),
    renderer: parameter(gpu?.UNMASKED_RENDERER_WEBGL ?? context.RENDERER),
    vendor: parameter(gpu?.UNMASKED_VENDOR_WEBGL ?? context.VENDOR),
  };
}

export function rendererStats(gl: WebGLRenderer, profile: string, shadowSize = 0) {
  const { memory, render } = gl.info;
  const context = gl.getContext();
  const lost = context.isContextLost();
  // После потери контекста браузер уже не отдаёт параметры GPU.
  const info = webglInfo.get(context) ?? (!lost ? readWebGLInfo(context) : undefined);
  if (info) webglInfo.set(context, info);
  return {
    lost,
    profile,
    dpr: gl.getPixelRatio(),
    bufferWidth: context.drawingBufferWidth,
    bufferHeight: context.drawingBufferHeight,
    canvasWidth: gl.domElement.width,
    canvasHeight: gl.domElement.height,
    shadowSize,
    programs: gl.info.programs?.length ?? 0,
    ...info,
    geometries: memory.geometries,
    textures: memory.textures,
    calls: render.calls,
    triangles: render.triangles,
  };
}
