/** Считывает доступные счётчики Three.js для диагностического снимка. */
import type { WebGLRenderer } from 'three';

export function rendererStats(gl: WebGLRenderer) {
  const { memory, render } = gl.info;
  return {
    lost: gl.getContext().isContextLost(),
    geometries: memory.geometries,
    textures: memory.textures,
    calls: render.calls,
    triangles: render.triangles,
  };
}
