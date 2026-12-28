import * as THREE from "three";
import { MeshStandardNodeMaterial } from "three/webgpu";
import {
  cross, dFdx, dFdy, dot, float, fwidth, length, max, mix, mx_noise_float, normalView, normalViewGeometry,
  normalize, output, positionGeometry, positionView, positionViewDirection, pow, saturate, screenUV,
  sign, smoothstep, uniform, vec3, vec4, cameraViewMatrix,
} from "three/tsl";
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
  return mx_noise_float(p).mul(smoothstep(.25, .8, length(fwidth(p))).oneMinus());
};

type Detail = { tint?: N; rough?: N; height?: N };

/** `fine` adds the relief; without it one soft noise varies colour and gloss. */
function detail(surface: Surface, fine: boolean): Detail {
  switch (surface) {
    case "brushed": {
      // Long scratches around the vessel: slow across, fast up and down.
      const lines = grain(vec3(3, 95, 3));
      const blotch = fine ? grain(vec3(3.1)) : float(0);
      return {
        tint: lines.mul(.07).add(blotch.mul(.05)).add(1),
        rough: lines.mul(.13).add(blotch.mul(.07)),
        height: fine ? lines.mul(.0011) : undefined,
      };
    }
    case "cast": {
      const tarnish = grain(vec3(5.5));
      const pits = fine ? grain(vec3(46)) : float(0);
      return {
        tint: mix(vec3(1), vec3(.80, .72, .60), saturate(tarnish.mul(.9).add(.18))).mul(pits.mul(.05).add(1)),
        rough: tarnish.mul(.13).add(pits.mul(.07)),
        height: fine ? pits.mul(.0016) : undefined,
      };
    }
    case "iron": {
      const coarse = grain(vec3(fine ? 26 : 16));
      const small = fine ? grain(vec3(70)) : float(0);
      return {
        tint: coarse.mul(.22).add(small.mul(.12)).add(1),
        rough: coarse.mul(.12),
        height: fine ? coarse.mul(.0045).add(small.mul(.0016)) : undefined,
      };
    }
    case "moulded": {
      // Plastic is almost even: slow gloss changes from the mould, and a faint orange peel.
      const flow = grain(vec3(2.6, 7, 7));
      const peel = fine ? grain(vec3(34)) : float(0);
      return { tint: flow.mul(.022).add(1), rough: flow.mul(.10).add(peel.mul(.03)), height: fine ? peel.mul(.00055) : undefined };
    }
    case "polished": {
      const smudge = grain(vec3(4.5));
      return { rough: saturate(smudge).mul(.12) };
    }
    case "painted": {
      const peel = fine ? grain(vec3(40)) : float(0);
      return { rough: peel.mul(.06), height: fine ? peel.mul(.0007) : undefined };
    }
    case "rubber": {
      const dust = grain(vec3(30));
      return { tint: dust.mul(.15).add(1), rough: dust.mul(.08) };
    }
    default:
      return {};
  }
}

const key: N = uniform(KEY);
/** Blue bounce from the stage along the silhouette, mostly from above and behind. */
const rim = (metal: number): N => {
  const facing = saturate(dot(normalView, positionViewDirection));
  const up = (cameraViewMatrix as N).transformDirection(vec3(0, 1, 0));
  const above = saturate(dot(normalView, up).mul(.5).add(.6));
  return vec3(.22, .50, .95).mul(pow(facing.oneMinus(), 3.5)).mul(above).mul(metal > .5 ? .34 : .26);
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
    metalness: fault ? Math.min(metalness, .35) : metalness,
    opacity,
    transparent: opacity < 1,
    depthWrite: opacity === 1,
  });
  const base = new THREE.Color(fault ?? color);
  const { tint = float(1), rough = float(0), height } = detail(surface, high);
  const node = material as N;
  node.colorNode = vec3(base.r, base.g, base.b).mul(tint);
  node.roughnessNode = max(float(fault ? .45 : roughness).add(rough), .045);
  if (height) node.normalNode = bump(height);
  if (fault) node.emissiveNode = vec3(base.r, base.g, base.b).mul(.3);
  let extra: N = rim(metalness);
  if (surface === "moulded" && !fault) extra = extra.add(translucency());
  node.outputNode = vec4(output.rgb.add(extra.mul(output.a)), output.a);
  // Darkens only the soft surrounding light, as creases do; the lamp still reaches them.
  if (high && opacity === 1) node.aoNode = mix(float(1), occlusionMap.sample(screenUV).r, occlusionOn);
  return material;
}
