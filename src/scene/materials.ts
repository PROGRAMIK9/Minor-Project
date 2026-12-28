import * as THREE from "three";
import { MeshBasicNodeMaterial } from "three/webgpu";
import {
  abs, cameraPosition, cos, float, fract, fwidth, hash, instanceIndex, length, max, min, mix,
  normalLocal, normalView, output, perspectiveDepthToViewZ, positionLocal, positionView, positionViewDirection,
  positionWorld, pow, saturate, screenUV, sin, smoothstep, time, uniform, uv, vec2, vec3, vec4,
} from "three/tsl";
import type { Status, Vec3 } from "../domain/types";
import { materialPreset } from "../domain/materials";
import { finishMaterial } from "./finishes";
import type { Finish } from "./finishes";
import { ambientMotion, occlusionMap, occlusionOn, reflectionDepth, reflectionMap, reflectionOn } from "./screen";
import { noise } from "./noise";
import { exact, ink, stageColor, undoAces, viewRay } from "./tone";
import type { N } from "./tone";

/** Selection, and its quieter hover version. */
export const MARK = "#ffc629";
export const MARK_SOFT = "#bfe0ff";

/** Ground height: just below parts lying at the default height. */
export const FLOOR = -.06;

const cache = new Map<string, THREE.Material>();
function cached<T extends THREE.Material>(key: string, make: () => T): T {
  let material = cache.get(key) as T | undefined;
  if (!material) cache.set(key, material = make());
  return material;
}

let high = true;
/** Chosen once per canvas, before anything is drawn. */
export const setDetail = (value: boolean) => {
  high = value;
};

/** Finishes of the Blender models, by the name of their material slot. */
const TRIM: Record<string, Finish> = {
  PVC: { color: "#eef0ee", metalness: 0, roughness: .40, surface: "moulded" },
  Brass: { color: "#d8a54c", metalness: 1, roughness: .30, surface: "cast" },
  Chrome: { color: "#e6ecef", metalness: 1, roughness: .07, surface: "polished" },
  Steel: { color: "#aab3b9", metalness: 1, roughness: .34, surface: "brushed" },
  Copper: { color: "#cf7a4e", metalness: 1, roughness: .27, surface: "cast" },
  "Cast iron": { color: "#4a4e51", metalness: .6, roughness: .72, surface: "iron" },
  Glass: { color: "#d5eef5", metalness: 0, roughness: .05, opacity: .3 },
  Rubber: { color: "#17191b", metalness: 0, roughness: .8, surface: "rubber" },
  Water: { color: "#2a9fe0", metalness: 0, roughness: .12, opacity: .8 },
  HandleRed: { color: "#cf2b22", metalness: 0, roughness: .36, surface: "painted" },
  HandleBlue: { color: "#1d56c4", metalness: 0, roughness: .36, surface: "painted" },
  DialFace: { color: "#f6f5ef", metalness: 0, roughness: .6 },
};

const STATUS_COLOR: Partial<Record<Status, string>> = {
  failed: "#e5484d",
  warning: "#f0a63a",
};

/** A named slot of a model that keeps its own finish. */
export const trimMaterial = (slot: string) =>
  cached(`trim:${slot}:${high}`, () => finishMaterial(TRIM[slot] ?? TRIM.Steel, high));

/** The slot that follows the material chosen in the inspector; faults tint it. */
export function bodyMaterial(name: string, status: Status) {
  const preset = materialPreset(name);
  const fault = STATUS_COLOR[status];
  return cached(`body:${preset.name}:${fault ?? ""}:${high}`, () =>
    finishMaterial({ ...(TRIM[preset.name] ?? TRIM.Steel), opacity: preset.opacity }, high, fault));
}

/** A flat colour that also feeds the bloom by the given share. */
function glowing(material: MeshBasicNodeMaterial, color: N, share: number) {
  material.colorNode = color.mul(1 - share);
  (material as N).emissiveNode = color.mul(share);
  return exact(material);
}

export const ghostMaterial = () =>
  // The same shader as glass, which is already compiled, so the ghost appears at once.
  cached(`ghost:${high}`, () => finishMaterial({ color: "#8ccbff", metalness: 0, roughness: .5, opacity: .5 }, high, "#8ccbff"));

/** Inverted hull: the back faces of a slightly inflated copy read as an outline. */
export const outlineMaterial = (kind: "selected" | "hover") =>
  cached(`outline:${kind}`, () => {
    const material = new MeshBasicNodeMaterial({ side: THREE.BackSide });
    material.positionNode = positionLocal.add(normalLocal.mul(kind === "selected" ? .026 : .016));
    return glowing(material, ink(kind === "selected" ? MARK : MARK_SOFT), kind === "selected" ? .55 : 0);
  });

export const flatMaterial = (color: string, opacity = 1, onTop = false) =>
  cached(`flat:${color}:${opacity}:${onTop}`, () =>
    exact(new MeshBasicNodeMaterial({
      color, opacity,
      transparent: opacity < 1 || onTop,
      depthTest: !onTop,
      depthWrite: opacity === 1 && !onTop,
    })));

/** Dashes along the Y axis of a unit cylinder stretched to `len`. */
export function dashMaterial(color: string, len: number) {
  const dashes = Math.max(2, Math.round(len / .16));
  return cached(`dash:${color}:${dashes}`, () => {
    const material = new MeshBasicNodeMaterial({ transparent: true });
    material.color.set(color);
    material.opacityNode = smoothstep(.45, .55, abs(fract(uv().y.mul(dashes)).sub(.5)).mul(2)).oneMinus();
    return exact(material);
  });
}

/** The wall of light behind everything; the floor fades into it. */
export const backdropMaterial = () =>
  cached("backdrop", () => {
    const material = new MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, depthTest: false });
    material.colorNode = stageColor(viewRay);
    return exact(material);
  });

/**
 * What the polished floor mirrors: sharp where a part touches it, softer and fainter the higher
 * the mirrored thing is. The picture itself is drawn small and only when something moved.
 */
const mirrored = (): N => {
  const at = vec2(screenUV.x.oneMinus(), screenUV.y);
  const floorZ = (positionView as N).z.negate();
  const away = positionWorld.sub(cameraPosition).length();
  // Looks around for the nearest thing, so a blurred edge keeps spreading outside its outline.
  const spread = .006;
  const near: N = [[0, 0], [spread, -spread], [-spread, spread]]
    .map(([x, y]) => reflectionDepth.sample(at.add(vec2(x, y))).r)
    .reduce((a: N, b: N) => min(a, b));
  const height = max((perspectiveDepthToViewZ(near, float(.1), float(250)) as N).negate().sub(floorZ).div(floorZ).mul(away), 0);
  const soft = reflectionMap.sample(at).level(height.mul(1.5).add(.6).min(4.2));
  // Water-clear at a glancing angle, nearly gone from above (Schlick).
  const grazing = pow(saturate(viewRay.y.negate()).oneMinus(), 4).mul(.7).add(.17);
  const share = grazing.mul(smoothstep(.1, 1.9, height).oneMinus()).mul(reflectionOn)
    // Nothing was drawn below the lower edge of the screen to blur into it.
    .mul(smoothstep(0, .05, screenUV.y.oneMinus()));
  // The picture is empty (alpha 0) between the parts; there the table keeps its own colour.
  return vec4(soft.rgb.min(soft.a.mul(.42)), soft.a).mul(share);
};

/** The drawing table: one-unit grid with stronger lines every five, dissolving into the haze. */
export const floorMaterial = () =>
  cached(`floor:${high}`, () => {
    const at = positionWorld.xz;
    const lines = (cell: number, width: number) => {
      const p = at.div(cell);
      const d = abs(fract(p.sub(.5)).sub(.5)).div(fwidth(p));
      return min(d.x, d.y).sub(width).clamp(0, 1).oneMinus();
    };
    const axis = (v: N) => abs(v).div(fwidth(v)).sub(.7).clamp(0, 1).oneMinus();
    // Reaches farther the higher the camera is, so a large network keeps its floor.
    const reach = max(float(1), abs(cameraPosition.y).div(9));
    const far = length(at.sub(cameraPosition.xz)).div(reach);
    const fade = smoothstep(12, 48, far);
    const onX = axis(at.y), onZ = axis(at.x);
    const line = max(max(lines(1, 0).mul(.15), lines(5, .25).mul(.34)), max(onX, onZ).mul(.6));
    const pen = mix(mix(ink("#9cc6ec"), ink("#e8776a"), onX), ink("#5fdce8"), onZ);
    // The lamp above the table, and a low mist that thickens toward the horizon in slow billows.
    const lamp = smoothstep(2, 24, length(at)).oneMinus();
    let table = mix(ink("#1a4369"), ink("#25609a"), lamp.mul(.75));
    if (high) {
      const billow = noise(vec3(at.x.mul(.11), at.y.mul(.11), time.mul(.03).mul(ambientMotion)));
      const mist = smoothstep(6, 30, far).mul(billow.mul(.5).add(.5));
      table = mix(table, ink("#3f7fb4"), mist.mul(.28));
    }
    const drawn = mix(mix(table, pen, line), stageColor(viewRay), fade);
    // Drawn after the solid parts, so what they hide costs nothing.
    const material = new MeshBasicNodeMaterial({ depthWrite: false });
    let light: N = undoAces(drawn);
    if (high) {
      const crease = mix(float(1), occlusionMap.sample(screenUV).r, occlusionOn.mul(smoothstep(8, 22, far).oneMinus()));
      const mirror = mirrored().mul(fade.oneMinus()).toVar();
      light = light.mul(crease.mul(.8).add(.2)).mul(mirror.a.oneMinus()).add(mirror.rgb);
    }
    material.colorNode = drawn;
    material.outputNode = vec4(light, output.a);
    material.fog = false;
    return material;
  });

/** Soft contact shadow: darkest in the middle, gone at the edge of its plane. */
export function contactMaterial(strength: number) {
  const step = Math.round(strength * 20) / 20;
  return cached(`contact:${step}`, () => {
    const p = uv().sub(.5).mul(2);
    const x = p.x.mul(p.x).oneMinus(), y = p.y.mul(p.y).oneMinus();
    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    material.color.set("#04111f");
    material.opacityNode = x.mul(x).mul(y).mul(y).mul(step);
    return material;
  });
}

/**
 * Arrow bands running along a tube. `direction` is +1 when water travels from the
 * start of the tube to its end. `solid` fills the gaps, for water seen through glass.
 */
export function flowMaterial(tubeLength: number, direction: 1 | -1, solid: boolean) {
  const bands = Math.max(1, Math.round(tubeLength / .34));
  return cached(`flow:${bands}:${direction}:${solid}`, () => {
    const along = uv().x.mul(bands);
    const around = abs(fract(uv().y.mul(4)).sub(.5)).mul(2);
    const phase = fract(along.sub(time.mul(1.5 * direction)).add(around.mul(.42 * direction)));
    const band = smoothstep(.0, .12, phase).mul(smoothstep(.42, .54, phase).oneMinus());
    const ends = smoothstep(0, .04, uv().x).mul(smoothstep(.96, 1, uv().x).oneMinus());
    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    material.opacityNode = mix(float(solid ? .55 : 0), float(.97), band).mul(ends);
    return glowing(material, mix(vec3(.02, .28, .72), vec3(.05, .48, .90), band), .15);
  });
}

/** Falling droplets, computed on the GPU from the instance number and the clock. */
export function dropletMaterial(
  { direction, speed, spread, life, drop }: {
    direction: Vec3;
    speed: number;
    spread: number;
    /** Seconds from the opening to the ground or to fading out. */
    life: number;
    /** Height above the ground. */
    drop: number;
  },
) {
  const id = float(instanceIndex);
  const random = (seed: number) => hash(id.add(seed * 101)).sub(.5);
  const phase = fract(time.div(life).add(hash(id)));
  const t = phase.mul(life);
  const velocity = uniform(new THREE.Vector3(...direction)).mul(speed)
    .add(vec3(random(1), random(2), random(3)).mul(spread));
  const travel = velocity.mul(t).sub(vec3(0, t.mul(t).mul(4.9), 0));
  const size = hash(id.add(7)).mul(.7).add(.5).mul(smoothstep(.8, 1, phase).oneMinus());
  const material = new MeshBasicNodeMaterial({ transparent: true });
  // A drop is clear in the middle and bright at its edge, with a glint from the lamp.
  const edge = pow(saturate(normalView.dot(positionViewDirection)).oneMinus(), 1.6);
  const glint = smoothstep(.86, .97, normalView.dot(vec3(.34, .82, .46)));
  const shade = mix(vec3(.05, .38, .78), vec3(.55, .86, 1), max(edge, glint));
  material.opacityNode = max(edge.mul(.6).add(.35), glint);
  material.positionNode = positionLocal.mul(size).add(vec3(travel.x, max(travel.y, float(-drop)), travel.z));
  return glowing(material, shade, .35);
}

/** The unbroken stream under an open tap (a cylinder, top at v = 1): clear core, bright edges. */
export const streamMaterial = () =>
  cached(`stream:${high}`, () => {
    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    const facing = saturate(abs(normalView.dot(positionViewDirection)));
    const edge = pow(facing.oneMinus(), 1.5);
    const strands = noise(vec3(uv().x.mul(9), positionWorld.y.mul(1.5).add(time.mul(4.5)), 0)).mul(.5).add(.5);
    const glint = smoothstep(.62, .85, strands);
    material.opacityNode = max(edge.mul(.75), glint.mul(.6)).add(.28).min(.95);
    if (high) {
      // The column narrows and wobbles a little as it falls.
      const sway = noise(vec3(positionWorld.y.mul(2.2).add(time.mul(5)), float(3), float(0)));
      material.positionNode = vec3(
        positionLocal.x.mul(sway.mul(.18).add(1)), positionLocal.y, positionLocal.z.mul(sway.mul(-.18).add(1)),
      );
    }
    return glowing(material, mix(vec3(.05, .42, .82), vec3(.62, .90, 1), max(edge, glint)), .4);
  });

/** Light focused by moving water: a net of bright threads (the classic folded sine pattern). */
const caustics = (at: N): N => {
  const t = time.mul(.55).mul(ambientMotion).add(23);
  const p = at.mul(3.1).sub(250);
  let i: N = p;
  let sum: N = float(1);
  for (let n = 1; n <= 4; n++) {
    const s = t.mul(1 - 3.5 / n);
    i = p.add(vec2(cos(s.sub(i.x)).add(sin(s.add(i.y))), sin(s.sub(i.y)).add(cos(s.add(i.x))))).toVar();
    sum = sum.add(length(vec2(p.x.div(sin(i.x.add(s)).div(.005)), p.y.div(cos(i.y.add(s)).div(.005)))).reciprocal());
  }
  return pow(abs(float(1.17).sub(pow(sum.div(4), 1.4))), 8).clamp(0, 1);
};

/** Where water lands: spreading rings and, in high quality, caustics around them. */
export const splashMaterial = (rings: boolean) =>
  cached(`splash:${high}:${rings}`, () => {
    // The disc is three units wide in high quality; the rings keep their size.
    const r = length(uv().sub(vec2(.5))).mul(high ? 3.2 / 1.3 * 2 : 2);
    const ring = (offset: number) => {
      const grow = fract(time.mul(.9).add(offset));
      return smoothstep(0, .1, abs(r.sub(grow))).oneMinus().mul(grow.oneMinus());
    };
    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    const waves = max(ring(0), ring(.5)).add(smoothstep(0, .5, r).oneMinus().mul(.3)).mul(smoothstep(.9, 1, r).oneMinus());
    let amount: N = rings ? waves : waves.mul(.4);
    let color: N = ink("#57b4ee");
    if (high) {
      const near = smoothstep(.1, 2.4, r).oneMinus();
      const net = caustics(positionWorld.xz).mul(near.mul(near)).mul(rings ? .7 : .5);
      color = mix(color, ink("#c6ecff"), saturate(net.mul(1.4)));
      amount = max(amount, net);
    }
    material.opacityNode = amount.min(.95);
    return glowing(material, color, .3);
  });

/** Pulsing disc on the port a new part will snap to. */
export const snapMaterial = (color: string) =>
  cached(`snap:${color}`, () => {
    const r = length(uv().sub(vec2(.5))).mul(2);
    const pulse = fract(time.mul(1.1));
    const wave = smoothstep(0, .14, abs(r.sub(pulse.mul(.55).add(.4)))).oneMinus().mul(pulse.oneMinus());
    const ring = smoothstep(.03, .08, abs(r.sub(.4))).oneMinus();
    const material = new MeshBasicNodeMaterial({
      transparent: true, depthTest: false, depthWrite: false,
    });
    material.opacityNode = max(max(wave, ring), smoothstep(.16, .22, r).oneMinus());
    return glowing(material, ink(color), .4);
  });
