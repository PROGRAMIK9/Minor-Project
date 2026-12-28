/**
 * Only the vector maths of three.js. The page and the store need it at start-up, and importing
 * it from "three" would make the buttons wait for the whole 3D engine.
 */
export { Euler } from "three/src/math/Euler.js";
export { Quaternion } from "three/src/math/Quaternion.js";
export { Ray } from "three/src/math/Ray.js";
export { Vector3 } from "three/src/math/Vector3.js";
