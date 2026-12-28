import * as THREE from "three";
import { texture, uniform } from "three/tsl";
import type { N } from "./tone";

/**
 * What the materials share with the optional full-screen passes in Effects.tsx. The pictures are
 * blank and their switches zero until that code has arrived, so nothing is recompiled for them.
 */
const picture = (options: THREE.RenderTargetOptions) => new THREE.RenderTarget(1, 1, options);

export const occlusion = picture({ depthBuffer: false });
export const reflection = picture({
  type: THREE.HalfFloatType,
  generateMipmaps: true,
  minFilter: THREE.LinearMipmapLinearFilter,
});
reflection.depthTexture = new THREE.DepthTexture(1, 1);

export const occlusionMap: N = texture(occlusion.texture);
export const reflectionMap: N = texture(reflection.texture);
export const reflectionDepth: N = texture(reflection.depthTexture);
export const occlusionOn: N = uniform(0);
export const reflectionOn: N = uniform(0);
/** Distance from the camera to the point it turns around. */
export const focus: N = uniform(18);
/** Zero when the visitor asked for less motion: stops movement that is only decoration. */
export const ambientMotion: N = uniform(
  window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 1,
);

/** Number of steps the extra passes can be reduced by, see Effects.tsx. */
export const ALL_EFFECTS = 3;

/** Solid parts are also on this layer: the only things the floor mirrors. */
export const SOLID = 1;
/** The floor, which joins the solids in the ambient occlusion pass. */
export const FLOOR_LAYER = 2;
export const solidLayers = new THREE.Layers();
solidLayers.enable(SOLID);
export const floorLayers = new THREE.Layers();
floorLayers.enable(FLOOR_LAYER);
