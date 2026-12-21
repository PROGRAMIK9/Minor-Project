// Ground truth for port world positions, computed with Three.js (the renderer).
// Every client — TypeScript, Python backend, Unity — must reproduce these values.
// Regenerate with: node scripts/gen-port-fixture.mjs
import { writeFileSync } from "node:fs";
import * as THREE from "three";

const H = Math.PI / 2;
const cases = [
  { name: "identity", position: [0, 0, 0], rotation3: [0, 0, 0], port: [1, 0, 0] },
  { name: "yaw quarter turn", position: [2, 0, -1], rotation3: [0, H, 0], port: [1, 0, 0] },
  { name: "rising pipe (z quarter turn)", position: [-3.41, 2.35, 0], rotation3: [0, 0, H], port: [-1, 0, 0] },
  { name: "x then y", position: [0, 1, 0], rotation3: [H, H, 0], port: [0, 1, 0] },
  { name: "y then z", position: [1, 1, 1], rotation3: [0, H, H], port: [1, 0, 0] },
  { name: "all three axes", position: [0.5, 0.25, -2], rotation3: [H, H, H], port: [0.34, 0, 0.23] },
  { name: "oblique", position: [0, 0, 0], rotation3: [0.3, -1.1, 2.2], port: [0.59, 1, 0] },
  { name: "tank inlet", position: [-4, 1.1, 0], rotation3: [0, 0, 0], port: [0.59, 1, 0] },
];
const round = (v) => Math.round(v * 1e9) / 1e9;
const out = cases.map((c) => {
  const w = new THREE.Vector3(...c.port)
    .applyEuler(new THREE.Euler(...c.rotation3, "XYZ"))
    .add(new THREE.Vector3(...c.position));
  return { ...c, expected: [w.x, w.y, w.z].map(round) };
});
writeFileSync(
  new URL("../shared/fixtures/port-world-positions.json", import.meta.url),
  JSON.stringify({ euler_order: "XYZ", tolerance: 1e-6, cases: out }, null, 2) + "\n",
);
console.log(`wrote ${out.length} cases`);
