import { useEffect, useState } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { touchShadows } from "./shadows";

/** One mesh of a model. Geometry is relative to `pivot`; `node` names the moving part. */
export type Piece = {
  geometry: THREE.BufferGeometry;
  /** Finish name, see materials.ts. */
  slot: string;
  node: string;
  pivot: THREE.Vector3;
};

const loader = new GLTFLoader();
const loaded = new Map<string, Piece[] | null>();
const loading = new Map<string, Promise<void>>();

async function load(name: string) {
  try {
    const response = await fetch(`${import.meta.env.BASE_URL}models/${name}.glb`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const { scene } = await loader.parseAsync(await response.arrayBuffer(), "");
    const pieces: Piece[] = [];
    for (const node of scene.children) {
      node.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (!mesh.isMesh) return;
        pieces.push({
          geometry: mesh.geometry,
          slot: (mesh.material as THREE.Material).name,
          node: node.name,
          pivot: node.position.clone(),
        });
      });
    }
    if (!pieces.length) throw new Error("no meshes");
    loaded.set(name, pieces);
  } catch (error) {
    console.warn(`Model ${name} is unavailable, using the built-in shape.`, error);
    loaded.set(name, null);
  }
  touchShadows();
}

function request(name: string) {
  if (!loading.has(name)) loading.set(name, load(name));
  return loading.get(name)!;
}

// The usual parts start loading with the engine instead of after its first frame.
["pipe_end", "pipe_middle", "coupling_union", "tank", "valve", "tap"].forEach(request);

/** Pieces of public/models/<name>.glb: undefined while loading, null when unavailable. */
export function useModel(name: string) {
  const [, refresh] = useState(0);
  useEffect(() => {
    if (loaded.has(name)) return;
    let active = true;
    void request(name).then(() => active && refresh((n) => n + 1));
    return () => {
      active = false;
    };
  }, [name]);
  return loaded.get(name);
}

// ---- Built-in shapes, used when a model file is missing -------------------------------------

const piece = (
  geometry: THREE.BufferGeometry,
  slot: string,
  node = "body",
  pivot: [number, number, number] = [0, 0, 0],
): Piece => ({ geometry, slot, node, pivot: new THREE.Vector3(...pivot) });

const alongX = (radius: number, length: number, x = 0) =>
  new THREE.CylinderGeometry(radius, radius, length, 24).rotateZ(Math.PI / 2).translate(x, 0, 0);

const upright = (radius: number, height: number, y: number) =>
  new THREE.CylinderGeometry(radius, radius, height, 24).translate(0, y, 0);

/** Elbow centre line: inlet on -X, outlet on -Z. */
export const elbowPath = () => {
  const reach = .62, bend = .515, k = bend * .5523;
  const path = new THREE.CurvePath<THREE.Vector3>();
  const v = (x: number, z: number) => new THREE.Vector3(x, 0, z);
  path.add(new THREE.LineCurve3(v(-reach, 0), v(-bend, 0)));
  path.add(new THREE.CubicBezierCurve3(v(-bend, 0), v(-bend + k, 0), v(0, -bend + k), v(0, -bend)));
  path.add(new THREE.LineCurve3(v(0, -bend), v(0, -reach)));
  return path;
};

const builders: Record<string, () => Piece[]> = {
  pipe_end: () => [piece(alongX(.145, .105, .0525), "PVC", "pipe_end")],
  pipe_middle: () => [piece(alongX(.125, 1), "PVC", "pipe_middle")],
  coupling_union: () => [piece(alongX(.18, .144), "Steel", "coupling_union")],
  valve: () => [
    piece(alongX(.15, .78), "Brass"),
    piece(new THREE.SphereGeometry(.22, 24, 16), "Brass"),
    piece(upright(.035, .22, .3), "Steel"),
    piece(new THREE.BoxGeometry(.5, .05, .09).translate(.19, .04, 0), "HandleRed", "valve_lever", [0, .4, 0]),
  ],
  tap: () => [
    piece(alongX(.1, .62, -.19), "Chrome"),
    piece(new THREE.SphereGeometry(.15, 24, 16), "Chrome"),
    piece(
      new THREE.TubeGeometry(
        new THREE.CubicBezierCurve3(
          new THREE.Vector3(.03, .05, .02),
          new THREE.Vector3(.15, .27, .1),
          new THREE.Vector3(.34, .31, .23),
          new THREE.Vector3(.34, 0, .23),
        ), 20, .066, 16,
      ),
      "Chrome",
    ),
    piece(upright(.04, .24, .22), "Steel"),
    piece(new THREE.BoxGeometry(.4, .04, .08).translate(0, .03, 0), "HandleBlue", "tap_handle", [0, .33, 0]),
  ],
  tank: () => [
    piece(new THREE.CapsuleGeometry(.42, .58, 10, 32).translate(0, .2, 0), "Steel"),
    piece(upright(.15, .08, .85), "Chrome"),
    // Leaves the wall, turns up and ends exactly at the port (.59, .25, 0).
    piece(
      new THREE.TubeGeometry(
        new THREE.CubicBezierCurve3(
          new THREE.Vector3(.36, .06, 0),
          new THREE.Vector3(.56, .06, 0),
          new THREE.Vector3(.59, .09, 0),
          new THREE.Vector3(.59, .25, 0),
        ), 20, .133, 18,
      ),
      "Steel",
      "tank_nozzle",
    ),
    piece(
      new THREE.CylinderGeometry(.021, .021, .496, 12).translate(0, .248, 0),
      "Water", "tank_level", [0, .032, .485],
    ),
  ],
  gauge: () => [
    piece(alongX(.13, 1), "Steel", "gauge_pipe"),
    piece(alongX(.16, .26), "Brass", "gauge_body"),
    piece(upright(.05, .3, .22), "Brass", "gauge_body"),
    piece(
      new THREE.CylinderGeometry(.25, .25, .1, 32).rotateX(Math.PI / 2).translate(0, .53, 0),
      "DialFace", "gauge_body",
    ),
    piece(new THREE.BoxGeometry(.016, .2, .006).translate(0, .07, 0), "HandleRed", "gauge_needle_front", [0, .53, .058]),
  ],
};
const built = new Map<string, Piece[]>();

export function builtInPieces(name: string): Piece[] {
  let pieces = built.get(name);
  if (!pieces) {
    if (builders[name]) pieces = builders[name]();
    else {
      // Every elbow file: elbow_90 plus the bore sizes.
      const radius = name.endsWith("dn15") ? .09 : name.endsWith("dn20") ? .108 : name.endsWith("dn32")
        ? .155
        : name.endsWith("dn40")
        ? .175
        : .125;
      pieces = [piece(new THREE.TubeGeometry(elbowPath(), 40, radius, 20), "PVC", name)];
    }
    built.set(name, pieces);
  }
  return pieces;
}
