import { memo, useEffect, useLayoutEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { PMREMGenerator } from "three/webgpu";
import type { WebGPURenderer } from "three/webgpu";
import { fog } from "three/tsl";
import type { ComponentEntity } from "../domain/types";
import { componentEuler } from "../domain/placement";
import { KEY } from "./finishes";
import { backdropMaterial, contactMaterial, FLOOR, floorMaterial } from "./materials";
import { floorLayers, focus, solidLayers } from "./screen";
import { softShadow } from "./softShadow";
import { hazeAmount, stageColor, undoAces, viewRay } from "./tone";
import { noRaycast } from "./Parts";
import { shadowsMoving, touchShadows } from "./shadows";
import { useStore } from "../state/stores";
import type { N } from "./tone";

const haze = fog(undoAces(stageColor(viewRay)), hazeAmount(focus)) as N;

/** A photo studio made of glowing panels: gives metal something to reflect without any image file. */
function studio() {
  const scene = new THREE.Scene();
  const box = new THREE.BoxGeometry();
  const add = (color: string, power: number, position: number[], scale: number[], inside = false) => {
    const material = new THREE.MeshBasicMaterial({ side: inside ? THREE.BackSide : THREE.FrontSide });
    material.color.set(color).multiplyScalar(power);
    const mesh = new THREE.Mesh(box, material);
    mesh.position.set(position[0], position[1], position[2]);
    mesh.scale.set(scale[0], scale[1], scale[2]);
    scene.add(mesh);
  };
  add("#c3c8d0", .55, [0, 4, 0], [30, 16, 30], true); // room
  add("#7f8794", .6, [0, -3.9, 0], [30, .2, 30]); // floor
  add("#ffffff", 7, [0, 11.5, 0], [12, .2, 9]); // overhead softbox
  add("#fff8ef", 8, [13, 6, 6], [.2, 8, 7]); // warm key
  add("#dcecff", 5, [-13, 5, 2], [.2, 9, 5]); // cool fill
  add("#ffffff", 6, [2, 6, -14], [16, 1.4, .2]); // rim strip
  add("#23272e", 1, [-6, 3, 13], [4, 12, .2]); // dark flag: contrast in chrome
  add("#23272e", 1, [9, 2, -13.5], [3, 10, .2]);
  return { scene, box };
}

export function StudioLight({ low, shadowMap }: { low: boolean; shadowMap: number }) {
  const { gl, scene, invalidate } = useThree();
  const light = useRef<THREE.DirectionalLight>(null);
  const components = useStore((s) => s.components);
  const explode = useStore((s) => s.explode);
  useEffect(() => touchShadows(), [components, explode]);
  // Fog, shadow filter and studio are part of the compiled materials, so they must be in place
  // before the first picture: added later, every material would be compiled twice.
  useLayoutEffect(() => {
    const stage = scene as THREE.Scene & { fogNode?: N };
    stage.fogNode = haze;
    if (light.current) (light.current.shadow as N).filterNode = softShadow;
    return () => {
      stage.fogNode = null;
    };
  }, [scene]);
  useFrame(({ camera, controls }) => {
    const target = (controls as unknown as { target?: THREE.Vector3 } | null)?.target;
    if (target) focus.value = camera.position.distanceTo(target);
    if (light.current) light.current.shadow.autoUpdate = shadowsMoving();
  });
  useLayoutEffect(() => {
    let active = true;
    const { scene: room, box } = studio();
    const generator = new PMREMGenerator(gl as unknown as WebGPURenderer);
    const target = generator.fromScene(room, .03);
    if (active) {
      scene.environment = target.texture;
      scene.environmentIntensity = .95;
      invalidate();
    }
    return () => {
      active = false;
      scene.environment = null;
      target.dispose();
      generator.dispose();
      box.dispose();
      room.traverse((o) => ((o as THREE.Mesh).material as THREE.Material | undefined)?.dispose());
    };
  }, [gl, scene, invalidate]);
  return (
    <directionalLight
      ref={light}
      layers={solidLayers}
      position={KEY.clone().multiplyScalar(16).toArray()}
      intensity={low ? 1.7 : 2.1}
      color="#fffaf3"
      castShadow={!low}
      shadow-mapSize={[shadowMap, shadowMap]}
      shadow-camera-left={-14}
      shadow-camera-right={14}
      shadow-camera-top={14}
      shadow-camera-bottom={-14}
      shadow-camera-far={45}
      shadow-bias={-.0004}
      shadow-normalBias={.025}
      shadow-radius={5 * shadowMap / 2048}
    />
  );
}

const ground = new THREE.PlaneGeometry(200, 200).rotateX(-Math.PI / 2);
/** The floor inside the reach of the lamp; there are no shadows beyond it. */
const shaded = new THREE.PlaneGeometry(46, 46).rotateX(-Math.PI / 2);
/** Down to a little below the horizon: the floor covers the rest. */
const dome = new THREE.SphereGeometry(120, 24, 10, 0, Math.PI * 2, 0, Math.PI * .56);
const patch = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);

export function Ground({ low }: { low: boolean }) {
  return (
    <>
      <mesh geometry={dome} material={backdropMaterial()} raycast={noRaycast} renderOrder={-10} frustumCulled={false} />
      {!low && (
        <mesh geometry={shaded} position={[0, FLOOR + .002, 0]} receiveShadow raycast={noRaycast} renderOrder={-2}>
          <shadowMaterial transparent opacity={.6} color="#06080b" depthWrite={false} />
        </mesh>
      )}
      <mesh geometry={ground} position={[0, FLOOR, 0]} material={floorMaterial()} layers={floorLayers} raycast={noRaycast} renderOrder={1} />
    </>
  );
}

/** Soft dark patch under a part. It fades as the part is lifted off the ground. */
export const ContactShadow = memo(function ContactShadow({ component: c }: { component: ComponentEntity }) {
  // Pipes have a footprint along their axis; everything else is roughly round.
  const half = c.type === "pipe" ? 1 : c.type === "valve" || c.type === "custom" ? .4 : 0;
  const axis = new THREE.Vector3(half, 0, 0).applyEuler(componentEuler(c));
  const flat = Math.hypot(axis.x, axis.z);
  const radius = c.type === "tank" ? .49 : .16;
  const gap = Math.max(0, c.position[1] - Math.abs(axis.y) - radius - FLOOR);
  const strength = .75 * Math.exp(-gap * 1.3);
  if (strength < .04) return null;
  const wide = (c.type === "tank" ? 1.7 : c.type === "curved-pipe" || c.type === "tap" ? 1.1 : .75) + gap * .5;
  return (
    <mesh
      geometry={patch}
      material={contactMaterial(strength)}
      position={[c.position[0], FLOOR + .004, c.position[2]]}
      rotation={[0, Math.atan2(-axis.z, axis.x), 0]}
      scale={[wide + 2 * flat, 1, wide]}
      raycast={noRaycast}
      renderOrder={-1}
    />
  );
});
