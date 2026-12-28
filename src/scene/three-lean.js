/**
 * Stands in for "three" in production builds. The scene draws with WebGPURenderer (which has its
 * own WebGL2 fallback), so the separate, older WebGLRenderer is never used. React Three Fiber
 * still names it, and would otherwise pull it into the download.
 */
export * from "three/webgpu";
export class WebGLRenderer {
  constructor() {
    throw new Error("Use WebGPURenderer, see src/scene/renderer.ts.");
  }
}
// Named by drei helpers this app does not use; the build drops both.
export const ShaderChunk = {}, ShaderLib = {}, UniformsLib = {}, UniformsUtils = {}, WebGLUtils = {};
