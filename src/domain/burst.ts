import type { ComponentEntity, Vec3 } from "./types";
import { variantFor } from "./materials";
import { componentEuler } from "./placement";
import * as THREE from "three";

/** Where a burst part is open and which way the water shoots out, in the part's own frame. */
export function burstOpening(c: ComponentEntity): { at: Vec3; direction: Vec3 } {
  const k = variantFor(c.diameter).scale;
  const turn = componentEuler(c);
  // Of the sides the wall can split on, the one that faces up and to the front.
  const seen = (d: Vec3) => {
    const v = new THREE.Vector3(...d).applyEuler(turn);
    return v.y + .8 * v.z + .01 * v.x;
  };
  const from = (at: Vec3, sides: Vec3[], out: number) => {
    const d = sides.reduce((best, one) => seen(one) > seen(best) + 1e-6 ? one : best);
    const size = Math.hypot(...d);
    const direction = d.map((v) => v / size) as Vec3;
    return { at: at.map((v, i) => v + direction[i] * out) as Vec3, direction };
  };
  if (c.type === "curved-pipe") return from([-.151, 0, -.151], [[.44, .78, .44], [.44, -.78, .44]], .11 * k);
  // The stem is gone, so the water leaves through its hole.
  if (c.type === "valve") return from([0, .3 * k, 0], [[.15, 1, .2]], 0);
  const xs = c.ports.map((p) => p.position[0]);
  return from([(Math.min(...xs) + Math.max(...xs)) / 2, 0, 0], [[0, .78, .62], [0, .78, -.62], [0, -.78, .62], [0, -.78, -.62]], .11 * k);
}
