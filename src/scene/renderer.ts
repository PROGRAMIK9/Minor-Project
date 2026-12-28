import { WebGPURenderer } from "three/webgpu";

export type RendererBackend = "webgpu" | "webgl2" | "2d";

type Options = {
  canvas: HTMLCanvasElement;
  low: boolean;
  forceWebGL: boolean;
  onReady: (backend: RendererBackend) => void;
  onLost: () => void;
  onError: (error: unknown) => void;
};

/**
 * three.js picks WebGPU when the browser offers a working adapter and falls back
 * to WebGL2 by itself. Setup is asynchronous: nothing may be drawn before onReady.
 */
export function createRenderer({ canvas, low, forceWebGL, onReady, onLost, onError }: Options) {
  const renderer = new WebGPURenderer({
    canvas,
    alpha: true,
    antialias: !low,
    stencil: false,
    forceWebGL,
    powerPreference: low ? "low-power" : "high-performance",
  });
  renderer.setClearColor(0x000000, 0);
  let disposed = false;
  renderer.onDeviceLost = (info) => {
    if (disposed) return;
    console.warn(`Graphics device lost (${info.api}): ${info.message}`);
    onLost();
  };
  renderer.init().then(() => {
    if (disposed) return;
    const { isWebGPUBackend } = renderer.backend as { isWebGPUBackend?: boolean };
    onReady(isWebGPUBackend ? "webgpu" : "webgl2");
  }).catch((error) => {
    if (!disposed) onError(error);
  });
  return {
    renderer,
    dispose: () => {
      disposed = true;
      // Fiber tears its scene down half a second after unmounting.
      window.setTimeout(() => {
        try {
          renderer.dispose();
        } catch {
          // A renderer that never finished starting has nothing to release.
        }
      }, 1000);
    },
  };
}
