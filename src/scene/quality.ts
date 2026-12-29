/**
 * Decide up front whether this device should get the "low" render profile.
 * Runs once, before the WebGL canvas is created, using cheap signals only.
 */
export function detectLowEndDevice(): { low: boolean; integrated: boolean; reasons: string[] } {
  const reasons: string[] = [];
  let integrated = false;
  const nav = navigator as Navigator & { deviceMemory?: number };
  if ((nav.hardwareConcurrency ?? 8) <= 4) reasons.push(`${nav.hardwareConcurrency} CPU threads`);
  if (nav.deviceMemory !== undefined && nav.deviceMemory <= 4) reasons.push(`${nav.deviceMemory} GB memory`);
  if (/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent)) reasons.push('mobile device');
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
    if (gl) {
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      const renderer = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
      // Graphics built into the processor: they share the computer's memory. Firefox reports every
      // Intel chip as "HD Graphics", so the exact model cannot be told.
      integrated = /Intel(?!.*\bArc\b)|Radeon(\(TM\))? (Vega|Graphics|\d+M\b)/i.test(renderer);
      // Software rasterisers and common integrated / mobile GPUs.
      if (/SwiftShader|llvmpipe|softpipe|Mali|Adreno [1-5]|PowerVR|Intel\(R\) (HD|UHD) Graphics [1-6]/i.test(renderer)) {
        reasons.push(renderer);
      }
      if (!(gl instanceof WebGL2RenderingContext)) reasons.push('WebGL 1 only');
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch {
    reasons.push('WebGL probe failed');
  }
  // One weak signal (e.g. 4 cores on a fast laptop) is not enough; two are.
  const strong = reasons.some(r => /mobile|SwiftShader|llvmpipe|softpipe|WebGL 1/i.test(r));
  return { low: strong || reasons.length >= 2, integrated, reasons };
}

/** Scale a geometry's segment count for the active profile. */
export const segments = (n: number, low: boolean) => (low ? Math.max(6, Math.round(n / 2)) : n);
