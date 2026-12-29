import * as THREE from "three";
import { float, floor, fract, texture3D } from "three/tsl";
import type { N } from "./tone";

const SIZE = 32;

/** Random values on a small cube that repeats seamlessly, made in memory once. */
const lattice = (() => {
  const data = new Uint8Array(SIZE ** 3);
  let seed = 20090401;
  for (let i = 0; i < data.length; i++) {
    seed = Math.imul(seed ^ (seed >>> 15), 1 | seed) + 0x6d2b79f5 | 0;
    data[i] = (seed ^ (seed >>> 14)) & 255;
  }
  const cube = new THREE.Data3DTexture(data, SIZE, SIZE, SIZE);
  cube.format = THREE.RedFormat;
  cube.minFilter = cube.magFilter = THREE.LinearFilter;
  cube.wrapS = cube.wrapT = cube.wrapR = THREE.RepeatWrapping;
  cube.unpackAlignment = 1;
  cube.needsUpdate = true;
  return cube;
})();

/**
 * Smooth noise from about -0.6 to 0.6, one bump per unit. A single texture read: computing the
 * same thing in the shader took the graphics driver seconds to compile for all the finishes.
 */
export const noise = (at: N): N => {
  const f = fract(at);
  const eased = floor(at).add(f.mul(f).mul(float(3).sub(f.mul(2)))).add(.5).div(SIZE);
  return (texture3D(lattice, eased, 0 as N) as N).r.sub(.5).mul(1.2);
};
