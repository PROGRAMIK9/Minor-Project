import * as THREE from "three";
import { cameraPosition, exp, abs, float, Fn, mat3, max, mix, normalize, output, positionWorld, vec3, vec4 } from "three/tsl";

// Shader graphs are built dynamically; three's types for them get in the way more than they help.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type N = any;

/**
 * The picture is finished with the ACES filmic curve, which bends every colour. Drawing-table
 * colours (stage, grid, selection, water marks) must match the page instead, so they are run
 * through the exact inverse of that curve first and come out unchanged.
 */
export const undoAces: N = Fn(([wanted]: N) => {
  const y = mat3(
    .643038, .311186, .045775,
    .059269, .931436, .009295,
    .005962, .063929, .930118,
  ).mul(wanted).clamp(0, .985).toVar();
  // y = (v² + .0245786v − .000090537) / (.983729v² + .432951·.983729v + .238081), solved for v.
  const a = y.mul(.983729).sub(1);
  const b = y.mul(.4329510 * .983729).sub(.0245786);
  const c = y.mul(.238081).add(.000090537);
  const v = b.negate().sub(b.mul(b).sub(a.mul(c).mul(4)).max(0).sqrt()).div(a.mul(2));
  return mat3(
    1.76474, -.67578, -.08896,
    -.14703, 1.16025, -.01322,
    -.03634, -.16244, 1.19877,
  ).mul(v).mul(.6);
});

/** Makes a flat material show its colour as authored. */
export function exact<T extends THREE.Material>(material: T): T {
  const node = material as N;
  node.outputNode = vec4(undoAces(output.rgb), output.a);
  node.fog = false;
  return material;
}

/** sRGB hex as linear shader colour. */
export const ink = (hex: string): N => {
  const { r, g, b } = new THREE.Color(hex);
  return vec3(r, g, b);
};

/** The page's blueprint blue, a little lighter toward the horizon. Display colour for a view direction. */
export const stageColor = (direction: N): N =>
  mix(ink("#1c4770"), ink("#2b6596"), exp(abs(direction.y).mul(-7)));

export const viewRay: N = normalize(positionWorld.sub(cameraPosition));

/** Haze that is thickest near the floor and starts behind the point the camera looks at. */
export const hazeAmount = (focus: N): N => {
  const beyond = max(positionWorld.sub(cameraPosition).length().sub(focus), 0);
  const low = exp(max(positionWorld.y, 0).mul(-.3));
  return float(1).sub(exp(beyond.mul(low.mul(.045).add(.012)).negate())).mul(.8);
};
