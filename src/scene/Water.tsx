import { useEffect, useMemo } from "react";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import type { Vec3 } from "../domain/types";
import { dropletMaterial, FLOOR, splashMaterial, streamMaterial } from "./materials";
import { noRaycast } from "./Parts";

const drop = new THREE.SphereGeometry(.032, 8, 6);
const disc = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
const column = new THREE.CylinderGeometry(.058, .036, 1, 14, 1, true).translate(0, -.5, 0);

/** Water leaving the network at `position`: an open tap, a leaking port or a burst part. */
export function WaterJet({ position, direction, kind, pressure, low, quiet = false }: {
  position: Vec3;
  direction: Vec3;
  kind: "outlet" | "leak" | "break";
  pressure: number;
  low: boolean;
  /** Leaves out the label. */
  quiet?: boolean;
}) {
  const height = Math.max(.05, position[1] - FLOOR);
  const [dx, dy, dz] = direction;
  const force = Math.min(1, pressure / 80);
  const speed = kind === "outlet" ? .4 : 1.2 + 2.4 * force;
  // Time to reach the ground: h = -v·t + g·t²/2.
  const rise = dy * speed;
  const life = Math.min(1.6, (rise + Math.sqrt(rise * rise + 19.6 * height)) / 9.8 + .12);
  const material = useMemo(
    () =>
      dropletMaterial({
        direction: [dx, dy, dz],
        speed,
        spread: kind === "outlet" ? .22 : kind === "break" ? 4.5 : .9,
        life,
        drop: height,
      }),
    [dx, dy, dz, speed, kind, life, height],
  );
  const droplets = useMemo(() => {
    const count = (kind === "break" ? 140 : 70) / (low ? 2 : 1);
    const mesh = new THREE.InstancedMesh(drop, material, count);
    for (let i = 0; i < count; i++) mesh.setMatrixAt(i, new THREE.Matrix4());
    // Droplets move on the GPU, so the bounds are unknown here.
    mesh.frustumCulled = false;
    mesh.raycast = noRaycast;
    return mesh;
  }, [material, kind, low]);
  useEffect(() => () => {
    // Fiber's dispose={null} hides the method on the object itself.
    THREE.InstancedMesh.prototype.dispose.call(droplets);
    material.dispose();
  }, [droplets, material]);
  return (
    <group position={position}>
      <primitive object={droplets} dispose={null} />
      {kind === "outlet" && (
        <mesh geometry={column} material={streamMaterial()} scale={[1, height, 1]} raycast={noRaycast} />
      )}
      {kind === "outlet" && (
        <mesh geometry={disc} material={splashMaterial(true)} position={[0, .012 - height, 0]} scale={low ? 1.3 : 3.2} raycast={noRaycast} />
      )}
      {kind !== "outlet" && !low && (
        <mesh
          geometry={disc}
          material={splashMaterial(false)}
          position={[dx * speed * life * .8, .012 - height, dz * speed * life * .8]}
          scale={kind === "break" ? 5 : 3.2}
          raycast={noRaycast}
        />
      )}
      {!quiet && <Html zIndexRange={[4, 0]} center position={[0, kind === "outlet" ? -.45 : .38, 0]} style={{ pointerEvents: "none" }}>
        <span className={`water-tag ${kind === "break" ? "break" : ""}`}>
          {kind === "break" ? `Burst at ${Math.round(pressure)} PSI` : kind === "outlet" ? "Outlet open" : "Leak"}
        </span>
      </Html>}
    </group>
  );
}
