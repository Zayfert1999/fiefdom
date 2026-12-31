/** Контракт используемой части N8AO 2.0.1, включая ресурсы его полноэкранных мешей. */
declare module 'n8ao' {
  import type { Camera, DataTexture, Material, Scene, WebGLRenderer, WebGLRenderTarget } from 'three';
  import { Pass } from 'postprocessing';

  interface ScreenQuad {
    dispose(): void;
  }

  export class N8AOPass extends Pass {
    constructor(scene: Scene, camera: Camera, width: number, height: number);
    autoDetectTransparency: boolean;
    beautyRenderTarget: WebGLRenderTarget;
    writeTargetInternal: WebGLRenderTarget;
    readTargetInternal: WebGLRenderTarget;
    accumulationRenderTarget: WebGLRenderTarget;
    depthDownsampleTarget?: WebGLRenderTarget;
    transparencyRenderTargetDWFalse?: WebGLRenderTarget;
    transparencyRenderTargetDWTrue?: WebGLRenderTarget;
    bluenoise: DataTexture;
    configuration: {
      aoRadius: number;
      intensity: number;
      halfRes: boolean;
      screenSpaceRadius: boolean;
      neuralDenoise: boolean;
      gammaCorrection: boolean;
      transparencyAware: boolean;
      accumulate: boolean;
    };
    accumulationQuad: ScreenQuad;
    depthDownsampleQuad?: ScreenQuad;
    depthCopyPass?: ScreenQuad;
    effectShaderQuad: ScreenQuad;
    poissonBlurQuad: ScreenQuad;
    standardDenoiseMaterial?: Material;
    neuralDenoiseMaterial?: Material;
    effectCompositerQuad: ScreenQuad;
    setQualityMode(mode: 'Performance' | 'Low' | 'Medium' | 'High' | 'Ultra'): void;
    setDisplayMode(mode: 'Combined' | 'AO'): void;
    render(renderer: WebGLRenderer, output: WebGLRenderTarget): void;
  }
}
