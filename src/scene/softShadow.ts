import { Fn, If, float, reference, texture, vec2 } from "three/tsl";
import type { N } from "./tone";

/** Points on a disc in a sunflower pattern, the outermost first. */
const TAPS = Array.from({ length: 14 }, (_, i) => {
  const r = Math.sqrt((13.5 - i) / 14), a = i * 2.39996;
  return [Math.cos(a) * r, Math.sin(a) * r];
});
const PROBES = 5;

/**
 * Even, round penumbra. Most of the picture is fully lit or fully shaded, which five points around
 * the rim of the disc already tell; only the edges of shadows pay for the other nine.
 */
export const softShadow: N = Fn(({ depthTexture, shadowCoord, shadow }: N) => {
  const step = vec2(1).div(reference("mapSize", "vec2", shadow) as N).mul(reference("radius", "float", shadow) as N) as N;
  const lit = ([x, y]: number[]): N =>
    (texture(depthTexture, shadowCoord.xy.add(step.mul(vec2(x, y)))) as N).compare(shadowCoord.z);
  const sum = (points: number[][]): N => points.map(lit).reduce((a, b) => a.add(b));
  const rim = sum(TAPS.slice(0, PROBES)).toVar() as N;
  const light = rim.div(PROBES).toVar() as N;
  If(rim.greaterThan(.01).and(rim.lessThan(PROBES - .01)), () => {
    light.assign(rim.add(sum(TAPS.slice(PROBES))).div(TAPS.length));
  });
  return float(light);
});
