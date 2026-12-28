import { float, reference, texture, vec2 } from "three/tsl";
import type { N } from "./tone";

const TAPS = 14;
/** Even, round penumbra: comparisons spread over a disc in a sunflower pattern. */
export const softShadow = ({ depthTexture, shadowCoord, shadow }: N): N => {
  const texel = vec2(1).div(reference("mapSize", "vec2", shadow) as N);
  const radius = reference("radius", "float", shadow) as N;
  let lit: N = float(0);
  for (let i = 0; i < TAPS; i++) {
    const r = Math.sqrt((i + .5) / TAPS), a = i * 2.39996;
    const at = shadowCoord.xy.add(texel.mul(radius).mul(vec2(Math.cos(a) * r, Math.sin(a) * r)));
    lit = lit.add((texture(depthTexture, at) as N).compare(shadowCoord.z));
  }
  return lit.div(TAPS);
};
