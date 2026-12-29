import * as THREE from "three";
import { MeshStandardNodeMaterial } from "three/webgpu";
import {
  cross, dFdx, dFdy, dot, float, fwidth, length, materialColor, materialRoughness, max, mix, normalView, normalViewGeometry,
  normalize, output, positionGeometry, positionView, positionViewDirection, pow, saturate, screenUV,
  sign, smoothstep, uniform, vec3, vec4, cameraViewMatrix,
} from "three/tsl";
import { noise } from "./noise";
import { occlusionMap, occlusionOn } from "./screen";
import type { N } from "./tone";

export type Finish = { color: string; metalness: number; roughness: number; opacity?: number; surface?: Surface };
type Surface = "moulded" | "brushed" | "cast" | "iron" | "polished" | "painted" | "rubber" | "plain";

/** Direction of the key light, see StudioLight. */
export const KEY = new THREE.Vector3(6, 13, 7).normalize();

/** Tilts the surface along a height field, using the change between neighbouring pixels. */
const bump = (height: N): N => {
  const px = dFdx(positionView), py = dFdy(positionView);
  const n = normalViewGeometry;
  const rx = cross(py, n), ry = cross(n, px);
  const det = dot(px, rx);
  const slope = sign(det).mul(dFdx(height).mul(rx).add(dFdy(height).mul(ry)));
  return normalize(det.abs().mul(n).sub(slope));
};

/** Noise that dissolves before its grain gets smaller than a pixel, so it never shimmers. */
const grain = (scale: N): N => {
  const p = (positionGeometry as N).mul(scale);
  return noise(p).mul(smoothstep(.25, .8, length(fwidth(p))).oneMinus());
};

/**
 * Two layers of noise per surface: a broad one and a fine one, each with its scale (bumps per unit
 * along x, y, z) and how far it moves colour, roughness and height. Numbers only, because every
 * finish shares one shader: a lit shader takes the driver about 0.2 s to compile.
 */
type Layer = { scale: [number, number, number]; tint?: number; rough?: number; height?: number };
const SURFACES: Record<Surface, { broad: Layer; fine?: Layer; stain?: string }> = {
  // Long scratches around the vessel: slow across, fast up and down.
  brushed: {
    broad: { scale: [3, 95, 3], tint: .07, rough: .13, height: .0011 },
    fine: { scale: [3.1, 3.1, 3.1], tint: .05, rough: .07 },
  },
  cast: {
    broad: { scale: [5.5, 5.5, 5.5], rough: .13 },
    fine: { scale: [46, 46, 46], tint: .05, rough: .07, height: .0016 },
    stain: "#e8dccb", // tarnish
  },
  iron: {
    broad: { scale: [26, 26, 26], tint: .22, rough: .12, height: .0045 },
    fine: { scale: [70, 70, 70], tint: .12, height: .0016 },
  },
  // Plastic is almost even: slow gloss changes from the mould, and a faint orange peel.
  moulded: {
    broad: { scale: [2.6, 7, 7], tint: .022, rough: .10 },
    fine: { scale: [34, 34, 34], rough: .03, height: .00055 },
  },
  polished: { broad: { scale: [4.5, 4.5, 4.5], rough: .06 } },
  painted: { broad: { scale: [3, 3, 3], rough: .05 }, fine: { scale: [40, 40, 40], rough: .06, height: .0007 } },
  rubber: { broad: { scale: [30, 30, 30], tint: .15, rough: .08 } },
  plain: { broad: { scale: [1, 1, 1] } },
};

/** `high` adds the fine layer and the relief; without it one soft noise varies colour and gloss. */
function detail(surface: Surface, high: boolean) {
  const { broad, fine, stain = "#ffffff" } = SURFACES[surface];
  const layer = ({ scale, tint = 0, rough = 0, height = 0 }: Layer) => {
    const n = grain(uniform(new THREE.Vector3(...scale)));
    const amount = uniform(new THREE.Vector3(tint, rough, height)) as N;
    return { n, move: amount.mul(n) };
  };
  const a = layer(broad);
  const move = high ? a.move.add(layer(fine ?? { scale: [1, 1, 1] }).move).toVar() : a.move;
  return {
    tint: mix(vec3(1), uniform(new THREE.Color(stain)) as N, saturate(a.n.mul(.9).add(.18))).mul(move.x.add(1)),
    rough: move.y,
    height: high ? move.z : undefined,
  };
}

const key: N = uniform(KEY);
/** Cool light from the studio along the silhouette, mostly from above and behind. */
const rim = (strength: N): N => {
  const facing = saturate(dot(normalView, positionViewDirection));
  const up = (cameraViewMatrix as N).transformDirection(vec3(0, 1, 0));
  const above = saturate(dot(normalView, up).mul(.5).add(.6));
  return vec3(.46, .56, .70).mul(pow(facing.oneMinus(), 3.5)).mul(above).mul(strength);
};

/**
 * Plastic lets a little light in: it creeps past the edge of the shadow side, and thin walls
 * glow when the light is behind them. Stands in for real subsurface scattering.
 */
const translucency = (): N => {
  const light = (cameraViewMatrix as N).transformDirection(key);
  const lit = dot(normalView, light);
  const wrap = saturate(lit.add(.55).div(1.55)).sub(saturate(lit)).max(0);
  const through = pow(saturate(dot(positionViewDirection, normalize(light.add(normalView.mul(.35))).negate())), 3);
  return vec3(1, .80, .60).mul(wrap.mul(.42).add(through.mul(.30)));
};

/** A lit material with procedural colour, gloss and relief. No image files. */
export function finishMaterial(
  { color, metalness, roughness, opacity = 1, surface = "plain" }: Finish,
  high: boolean,
  fault?: string,
) {
  const material = new MeshStandardNodeMaterial({
    color: fault ?? color,
    metalness: fault ? Math.min(metalness, .35) : metalness,
    roughness: fault ? .45 : roughness,
    emissive: fault ?? "#000000",
    emissiveIntensity: .12,
    opacity,
    transparent: opacity < 1,
    depthWrite: opacity === 1,
  });
  // Colours and strengths stay adjustable values, so all finishes, and sound
  // and burst versions of a part, come out as the same shader and are compiled once.
  const { tint, rough, height } = detail(surface, high);
  const node = material as N;
  node.colorNode = (materialColor as N).mul(tint);
  node.roughnessNode = max((materialRoughness as N).add(rough), .045);
  if (height) node.normalNode = bump(height);
  const extra = rim(uniform(fault ? .06 : metalness > .5 ? .34 : .2))
    .add(translucency().mul(uniform(surface === "moulded" && !fault ? 1 : 0)));
  node.outputNode = vec4(output.rgb.add(extra.mul(output.a)), output.a);
  // Darkens only the soft surrounding light, as creases do; the lamp still reaches them.
  if (high && opacity === 1) node.aoNode = mix(float(1), occlusionMap.sample(screenUV).r, occlusionOn);
  return material;
}
