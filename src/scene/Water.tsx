import { useEffect, useMemo } from "react";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import type { Vec3 } from "../domain/types";
import { dropletMaterial, FLOOR, splashMaterial, streamMaterial } from "./materials";
import { noRaycast } from "./Parts";

const drop = new THREE.SphereGeometry(.021, 10, 8);
const disc = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
const GRAVITY = 9.8;
const SIDES = 14, STEPS = 28;

/**
 * The unbroken stream from an opening down to the ground: a tube along the path of the falling
 * water that narrows as the water speeds up. Its v coordinate is the distance travelled.
 */
function streamGeometry(direction: Vec3, speed: number, radius: number, time: number) {
  const start = new THREE.Vector3(...direction).multiplyScalar(speed);
  const side = new THREE.Vector3(direction[2], 0, -direction[0]);
  if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
  side.normalize();
  const at = new THREE.Vector3(), last = new THREE.Vector3(), ahead = new THREE.Vector3(), across = new THREE.Vector3();
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [], index: number[] = [];
  let travelled = 0;
  for (let i = 0; i <= STEPS; i++) {
    const t = time * i / STEPS;
    at.copy(start).multiplyScalar(t).y -= GRAVITY / 2 * t * t;
    travelled += at.distanceTo(last);
    last.copy(at);
    ahead.copy(start).y -= GRAVITY * t;
    // The same water passes every height, so a faster stream is a thinner one.
    const r = radius * Math.max(.5, Math.sqrt((speed + .5) / (ahead.length() + .5)));
    across.crossVectors(ahead.normalize(), side);
    for (let j = 0; j <= SIDES; j++) {
      const a = j / SIDES * Math.PI * 2, x = Math.cos(a), y = Math.sin(a);
      const n = [side.x * x + across.x * y, side.y * x + across.y * y, side.z * x + across.z * y];
      normals.push(...n);
      positions.push(at.x + n[0] * r, at.y + n[1] * r, at.z + n[2] * r);
      uvs.push(j / SIDES, travelled);
      if (i && j) {
        const d = i * (SIDES + 1) + j, b = d - SIDES - 1;
        index.push(b - 1, b, d - 1, b, d, d - 1);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  return geometry;
}

/** Water leaving the network at `position`: an open tap, a leaking port or a burst part. */
export function WaterJet({ position, direction, kind, pressure, low }: {
  position: Vec3;
  direction: Vec3;
  kind: "outlet" | "leak" | "break";
  pressure: number;
  low: boolean;
}) {
  const height = Math.max(.05, position[1] - FLOOR);
  const [dx, dy, dz] = direction;
  const force = Math.min(1, pressure / 80);
  const speed = kind === "outlet" ? .9 : kind === "break" ? 2 + 3 * force : 1.2 + 2.4 * force;
  // Time to reach the ground: h = -v·t + g·t²/2.
  const rise = dy * speed;
  const fall = (rise + Math.sqrt(rise * rise + 2 * GRAVITY * height)) / GRAVITY;
  const burst = kind === "break";
  const landing: Vec3 = [dx * speed * fall, .012 - height, dz * speed * fall];
  const material = useMemo(
    () =>
      burst
        ? dropletMaterial({ direction: [dx, dy, dz], speed: speed * .9, spread: 2.6, life: Math.min(2, fall + .12), drop: height })
        // Everywhere else the drops are the little crown where the stream lands.
        : dropletMaterial({ direction: [0, 1, 0], speed: 1.25, spread: 1.7, life: .3, drop: 0 }),
    [burst, dx, dy, dz, speed, fall, height],
  );
  const droplets = useMemo(() => {
    const count = (burst ? 150 : 22) / (low ? 2 : 1);
    const mesh = new THREE.InstancedMesh(drop, material, count);
    for (let i = 0; i < count; i++) mesh.setMatrixAt(i, new THREE.Matrix4());
    // Droplets move on the GPU, so the bounds are unknown here.
    mesh.frustumCulled = false;
    mesh.raycast = noRaycast;
    return mesh;
  }, [material, burst, low]);
  useEffect(() => () => {
    // Fiber's dispose={null} hides the method on the object itself.
    THREE.InstancedMesh.prototype.dispose.call(droplets);
    material.dispose();
  }, [droplets, material]);
  const streams = useMemo(() => {
    if (!burst) return [streamGeometry([dx, dy, dz], speed, kind === "outlet" ? .078 : .085, fall)];
    // A torn wall throws a fan: one strong stream and a thinner one on each side.
    return [[0, 1, .095], [-.3, .92, .055], [.27, .8, .06]].map(([turn, pace, radius]) => {
      const c = Math.cos(turn), s = Math.sin(turn), v = speed * pace, up = dy * v;
      return streamGeometry([dx * c + dz * s + turn * .3, dy, dz * c - dx * s], v, radius, (up + Math.sqrt(up * up + 2 * GRAVITY * height)) / GRAVITY);
    });
  }, [burst, dx, dy, dz, speed, kind, fall, height]);
  useEffect(() => () => streams.forEach((stream) => stream.dispose()), [streams]);
  return (
    <group position={position}>
      <primitive object={droplets} position={burst ? [0, 0, 0] : landing} dispose={null} />
      {streams.map((stream, i) => <mesh key={i} geometry={stream} material={streamMaterial()} raycast={noRaycast} />)}
      {(!burst || !low) && (
        <mesh
          geometry={disc}
          material={splashMaterial(!burst)}
          position={landing}
          scale={low ? 1.3 : burst ? 5 : 3.2}
          raycast={noRaycast}
        />
      )}
      <Html zIndexRange={[4, 0]} center position={[0, kind === "outlet" ? -.45 : .38, 0]} style={{ pointerEvents: "none" }}>
        <span className={`water-tag ${burst ? "break" : ""}`}>
          {burst ? `Burst, ${Math.round(pressure)} PSI` : kind === "outlet" ? "Outlet open" : "Leak"}
        </span>
      </Html>
    </group>
  );
}
