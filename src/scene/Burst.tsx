import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { burstOpening } from "../domain/burst";
import { componentEuler } from "../domain/placement";
import { variantFor } from "../domain/materials";
import type { ComponentEntity } from "../domain/types";
import { bodyMaterial, FLOOR } from "./materials";
import { elbowPath } from "./models";
import { touchShadows } from "./shadows";

/** The same part always tears the same way. */
function randomFor(id: string) {
  let seed = 7;
  for (const char of id) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619);
  return () => {
    seed = Math.imul(seed ^ (seed >>> 15), 2246822519) + 0x6d2b79f5 | 0;
    return ((seed ^ (seed >>> 13)) >>> 0) / 4294967296;
  };
}

const ALONG = 72, AROUND = 40;

/**
 * A tube split open lengthwise in the middle, with ragged lips bent outwards.
 * `skin` is the outside; `wound` is the inside of the wall and its torn edge.
 */
export function tornTube(path: THREE.Curve<THREE.Vector3>, k: number, id: string, out: THREE.Vector3) {
  const random = randomFor(id);
  const jag = Array.from({ length: ALONG + 1 }, () => random());
  const tongue = Array.from({ length: 12 }, () => .55 + random() * .9);
  const length = path.getLength(), half = Math.min(.42, length * .42);
  const outer = .125 * k, inner = .096 * k;
  const skin: number[] = [], wall: number[] = [], normals: number[] = [];
  const at = new THREE.Vector3(), along = new THREE.Vector3(), up = new THREE.Vector3(), side = new THREE.Vector3();
  const ray = new THREE.Vector3();
  const closed: boolean[] = [];
  for (let i = 0; i <= ALONG; i++) {
    const s = i / ALONG;
    path.getPointAt(s, at);
    path.getTangentAt(s, along);
    up.copy(out).addScaledVector(along, -out.dot(along)).normalize();
    side.crossVectors(along, up);
    const reach = Math.max(0, 1 - ((s - .5) * length / half) ** 2);
    // Teeth of the same size on every length of pipe.
    const tooth = s * length / .045, near = Math.floor(tooth);
    const ragged = THREE.MathUtils.lerp(jag[near % jag.length], jag[(near + 1) % jag.length], tooth - near);
    const gap = reach && .8 * Math.sqrt(reach) * (.62 + .6 * ragged);
    closed.push(!gap);
    for (let j = 0; j <= AROUND; j++) {
      // Only the wall near the split gives way; the back stays round.
      const even = Math.PI * 2 * j / AROUND, shift = (d: number) => gap * Math.max(0, 1 - d / 1.4);
      const a = even + shift(even) - shift(Math.PI * 2 - even);
      ray.copy(up).multiplyScalar(Math.cos(a)).addScaledVector(side, Math.sin(a));
      const lip = Math.max(0, 1 - Math.min(a - gap, Math.PI * 2 - gap - a) / .9);
      const bend = k * reach * (.012 + .11 * lip * lip * tongue[Math.floor(s * 5.99) + (a > Math.PI ? 6 : 0)]);
      for (const [list, r] of [[skin, outer], [wall, inner]] as const) {
        list.push(at.x + ray.x * (r + bend), at.y + ray.y * (r + bend), at.z + ray.z * (r + bend));
      }
      normals.push(ray.x, ray.y, ray.z);
    }
  }
  const row = AROUND + 1;
  const outside: number[] = [], inside: number[] = [];
  for (let i = 0; i < ALONG; i++) {
    for (let j = 0; j < AROUND; j++) {
      const a = i * row + j, b = a + row;
      outside.push(a, a + 1, b, b, a + 1, b + 1);
      inside.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const build = (positions: number[], index: number[]) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array(positions.length / 3 * 2), 2));
    geometry.setIndex(index);
    geometry.computeVertexNormals();
    return geometry;
  };
  const skinShape = build(skin, outside);
  // Where the tube is whole its two edges meet, and must not show a seam.
  const normal = skinShape.getAttribute("normal");
  closed.forEach((whole, i) => {
    if (whole) for (const j of [0, AROUND]) normal.setXYZ(i * row + j, ...(normals.slice((i * row + j) * 3, (i * row + j) * 3 + 3) as [number, number, number]));
  });
  // The torn edge has its own corners, so it stays sharp.
  const positions = [...wall];
  for (const j of [0, AROUND]) {
    for (let i = 0; i < ALONG; i++) {
      if (closed[i] && closed[i + 1]) continue;
      const first = positions.length / 3, a = i * row + j, b = a + row;
      for (const [list, v] of [[skin, a], [skin, b], [wall, a], [wall, b]] as const) positions.push(list[v * 3], list[v * 3 + 1], list[v * 3 + 2]);
      if (j) inside.push(first, first + 2, first + 1, first + 1, first + 2, first + 3);
      else inside.push(first, first + 1, first + 2, first + 1, first + 3, first + 2);
    }
  }
  return { skin: skinShape, wound: build(positions, inside) };
}

/** The open middle of a burst pipe or elbow. */
export function TornBody({ component: c, from = 0, to = 0 }: { component: ComponentEntity; from?: number; to?: number }) {
  const k = variantFor(c.diameter).scale;
  const side = burstOpening(c).direction.join();
  const { skin, wound } = useMemo(() => {
    const path = c.type === "curved-pipe" ? elbowPath() : new THREE.LineCurve3(new THREE.Vector3(from, 0, 0), new THREE.Vector3(to, 0, 0));
    return tornTube(path, k, c.id, new THREE.Vector3(...side.split(",").map(Number)));
  }, [c.id, c.type, k, from, to, side]);
  useEffect(() => () => {
    skin.dispose();
    wound.dispose();
  }, [skin, wound]);
  return (
    <>
      <mesh geometry={skin} material={bodyMaterial(c.material, "normal")} castShadow receiveShadow />
      <mesh geometry={wound} material={bodyMaterial(c.material, "failed")} castShadow receiveShadow />
    </>
  );
}

const CHIPS = 11, SPLIT_SECONDS = 1 / 30;
let chip: THREE.BufferGeometry | null = null;
/** A curved splinter of pipe wall. */
function chipShape() {
  if (!chip) {
    const outline = new THREE.Shape([[-.07, -.02], [-.02, -.045], [.06, -.03], [.075, .015], [.01, .045], [-.05, .03]].map(([x, y]) => new THREE.Vector2(x, y)));
    chip = new THREE.ExtrudeGeometry(outline, { depth: .02, bevelEnabled: false }).rotateX(-Math.PI / 2);
  }
  return chip;
}

/** Splinters thrown out of the opening. They come to rest on the floor and then cost nothing. */
export function Debris({ component: c, flying }: { component: ComponentEntity; flying: boolean }) {
  // Only a burst that is seen happening throws splinters; later they just lie there.
  const age = useRef(flying ? 0 : 60);
  const chips = useMemo(() => {
    const random = randomFor(`${c.id}:chips`);
    const { at, direction } = burstOpening(c);
    const turn = componentEuler(c);
    const start = new THREE.Vector3(...at).applyEuler(turn).add(new THREE.Vector3(...c.position));
    const main = new THREE.Vector3(...direction).applyEuler(turn);
    return Array.from({ length: CHIPS }, () => {
      const speed = new THREE.Vector3(random() - .5, random() * .7, random() - .5).multiplyScalar(3.2).addScaledVector(main, 1.2 + random() * 1.8);
      const height = Math.max(0, start.y - FLOOR - .012);
      const land = (speed.y + Math.sqrt(speed.y ** 2 + 19.6 * height)) / 9.8;
      return {
        start, speed, land, size: .55 + random() * .9, yaw: random() * 6.28,
        axis: new THREE.Vector3(random() - .5, random() - .5, random() - .5).normalize(), spin: 6 + random() * 14,
      };
    });
    // Splinters stay where they fell when the part is moved later.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.id]);
  const mesh = useMemo(() => {
    const made = new THREE.InstancedMesh(chipShape(), bodyMaterial(c.material, "normal"), CHIPS);
    made.castShadow = made.receiveShadow = true;
    made.frustumCulled = false;
    made.raycast = () => null;
    return made;
  }, [c.material]);
  useEffect(() => () => {
    THREE.InstancedMesh.prototype.dispose.call(mesh);
  }, [mesh]);
  const drawn = useRef<THREE.InstancedMesh | null>(null);
  useFrame(({ invalidate }, dt) => {
    const last = chips.reduce((most, one) => Math.max(most, one.land), 0);
    if (drawn.current === mesh && age.current > last) return;
    drawn.current = mesh;
    age.current += Math.min(dt, SPLIT_SECONDS);
    const place = new THREE.Matrix4(), at = new THREE.Vector3(), turn = new THREE.Quaternion(), flat = new THREE.Quaternion(), size = new THREE.Vector3();
    chips.forEach((one, i) => {
      const t = Math.min(age.current, one.land);
      at.copy(one.start).addScaledVector(one.speed, t);
      at.y -= 4.9 * t * t;
      flat.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, one.yaw);
      // The spin runs out exactly at the landing, flat on the floor.
      turn.setFromAxisAngle(one.axis, (one.land - t) * one.spin).multiply(flat);
      mesh.setMatrixAt(i, place.compose(at, turn, size.setScalar(one.size)));
    });
    mesh.instanceMatrix.needsUpdate = true;
    touchShadows(200);
    invalidate();
  });
  return <primitive object={mesh} dispose={null} />;
}
