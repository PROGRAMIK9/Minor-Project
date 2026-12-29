import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { MeshBasicNodeMaterial, NodeMaterial, PostProcessing, QuadMesh } from "three/webgpu";
import type { WebGPURenderer } from "three/webgpu";
import { emissive, exp, float, mrt, output, pass, perspectiveDepthToViewZ, texture, uv, vec2, vec4 } from "three/tsl";
import { bloom } from "three/examples/jsm/tsl/display/BloomNode.js";
import { ao } from "three/examples/jsm/tsl/display/GTAONode.js";
import { FLOOR } from "./materials";
import { ALL_EFFECTS, FLOOR_LAYER, occlusion, occlusionOn, reflection, reflectionOn, SOLID } from "./screen";
import { shadowsMoving, touchShadows } from "./shadows";
import type { N } from "./tone";

const size = new THREE.Vector2();
const point = new THREE.Vector3();

// three 0.180 keeps one compiled shader per material and forgets that the glow pass needs a
// second output, so a material seen before would draw nothing there. Give that pass its own key.
let glowKey = false;
for (const { prototype } of [THREE.Material, NodeMaterial]) {
  const { customProgramCacheKey } = prototype;
  prototype.customProgramCacheKey = function key(this: THREE.Material) {
    return customProgramCacheKey.call(this) + (glowKey ? ":glow" : "");
  };
}

/** What the polished floor sees: the solid parts from a camera mirrored below the floor. */
function mirrorPass() {
  const camera = new THREE.PerspectiveCamera();
  camera.layers.set(SOLID);
  return (gl: WebGPURenderer, scene: THREE.Scene, eye: THREE.PerspectiveCamera) => {
    reflection.setSize(Math.max(1, Math.round(size.x * .4)), Math.max(1, Math.round(size.y * .4)));
    const across = (v: THREE.Vector3) => v.setY(2 * FLOOR - v.y);
    camera.position.copy(across(eye.getWorldPosition(point)));
    camera.up.set(0, 1, 0).applyQuaternion(eye.quaternion).setY(-camera.up.y);
    eye.getWorldDirection(point).setY(-point.y);
    camera.lookAt(point.add(camera.position));
    camera.updateMatrixWorld();
    camera.projectionMatrix.copy(eye.projectionMatrix);
    camera.projectionMatrixInverse.copy(eye.projectionMatrixInverse);
    camera.near = eye.near;
    camera.far = eye.far;
    gl.setRenderTarget(reflection);
    gl.render(scene, camera);
  };
}

/** Depth of the solids and the floor at half size, ambient occlusion from it, and a smoothing pass. */
function occlusionPass(eye: THREE.PerspectiveCamera) {
  const camera = eye.clone();
  camera.layers.set(SOLID);
  camera.layers.enable(FLOOR_LAYER);
  const depth = new THREE.RenderTarget(1, 1);
  depth.depthTexture = new THREE.DepthTexture(1, 1);
  const plain = new MeshBasicNodeMaterial({ colorWrite: false });
  const depthMap = texture(depth.depthTexture) as N;
  const occluded = ao(depthMap, null as N, camera);
  occluded.resolutionScale = .5;
  occluded.samples.value = 12;
  occluded.radius.value = .42;
  occluded.thickness.value = .6;
  occluded.scale.value = 1.25;
  const picture = occluded.getTextureNode() as N;
  const smooth = new NodeMaterial();
  const at = uv();
  const viewZ = (p: N): N => perspectiveDepthToViewZ(depthMap.sample(p).r, float(eye.near), float(eye.far));
  const here = viewZ(at).toVar();
  const texel = vec2(1).div(occluded.resolution as N) as N;
  let sum: N = float(0), weight: N = float(0);
  // The noise repeats every five pixels; nine filtered taps cover one tile without crossing edges.
  for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) {
    const p = (at as N).add(texel.mul(vec2(x * 1.6, y * 1.6)));
    const w = exp((viewZ(p).sub(here) as N).abs().mul(-9)) as N;
    sum = sum.add(picture.sample(p).r.mul(w));
    weight = weight.add(w);
  }
  smooth.fragmentNode = vec4(sum.div(weight.max(.001)), 0, 0, 1);
  const quad = new QuadMesh(smooth);
  return {
    render: (gl: WebGPURenderer, scene: THREE.Scene) => {
      const w = Math.max(1, Math.round(size.x / 2)), h = Math.max(1, Math.round(size.y / 2));
      depth.setSize(w, h);
      occlusion.setSize(w, h);
      camera.position.copy(eye.position);
      camera.quaternion.copy(eye.quaternion);
      camera.updateMatrixWorld();
      camera.projectionMatrix.copy(eye.projectionMatrix);
      camera.projectionMatrixInverse.copy(eye.projectionMatrixInverse);
      const { overrideMaterial } = scene;
      scene.overrideMaterial = plain;
      gl.setRenderTarget(depth);
      gl.render(scene, camera);
      scene.overrideMaterial = overrideMaterial;
      gl.setRenderTarget(occlusion);
      quad.render(gl);
    },
    dispose: () => {
      depth.depthTexture?.dispose();
      depth.dispose();
      plain.dispose();
      occluded.dispose();
      smooth.dispose();
    },
  };
}

/** The scene plus a glow from water, selection and faults only: each writes its own share. */
function glowPass(gl: WebGPURenderer, scene: THREE.Scene, camera: THREE.Camera) {
  const main = pass(scene, camera, { samples: 4 });
  main.setMRT(mrt({ output, emissive: vec4(emissive, output.a) }));
  const glow = bloom(main.getTextureNode("emissive") as N, .4, .35, 0);
  const post = new PostProcessing(gl);
  post.outputNode = (main.getTextureNode("output") as N).add(vec4((glow as N).rgb, 0));
  // Glow colours stay below one, so eight bits a channel are enough.
  main.getTexture("emissive").type = THREE.UnsignedByteType;
  // three fills these in on the first draw; preparing ahead needs them now.
  main.renderTarget.samples = 4;
  return {
    /** Compiles in the background what is on screen, so switching the passes on does not freeze the page. */
    prepare: () => {
      const target = gl.getRenderTarget(), outputs = gl.getMRT();
      gl.setRenderTarget(main.renderTarget);
      gl.setMRT(main.getMRT());
      glowKey = true;
      // Everything that depends on the target happens before this returns; only the waiting is left.
      const done = gl.compileAsync(scene, camera);
      glowKey = false;
      gl.setRenderTarget(target);
      gl.setMRT(outputs);
      return done;
    },
    render: () => {
      glowKey = true;
      post.render();
      glowKey = false;
    },
    dispose: () => {
      post.dispose();
      glow.dispose();
      main.dispose();
    },
  };
}

/**
 * Everything drawn beyond the plain scene, loaded after the first picture is on screen.
 * Level 3: glow, ambient occlusion and floor reflection. 2: no glow. 1: reflection only. 0: none.
 * Reflection and occlusion are redrawn only when the camera or a part moved.
 */
export default function Effects({ level, glow: glowing }: { level: number; glow: boolean }) {
  const { gl, scene, camera, invalidate } = useThree();
  const renderer = gl as unknown as WebGPURenderer;
  const eye = camera as THREE.PerspectiveCamera;
  const mirror = useMemo(() => mirrorPass(), []);
  const creases = useMemo(() => occlusionPass(eye), [eye]);
  // Left out where it is never used: its pictures and second set of shaders take a lot of memory.
  const glow = useMemo(() => glowing ? glowPass(renderer, scene, eye) : null, [glowing, renderer, scene, eye]);
  /** Highest level that may run yet. */
  const warm = useRef(0);
  const seen = useMemo(() => ({ view: new THREE.Matrix4(), size: new THREE.Vector2(), level: -1 }), []);
  useEffect(() => () => creases.dispose(), [creases]);
  useEffect(() => {
    let active = true;
    // One pass after the other: each still has a little to compile when it first runs.
    const begin = () => {
      if (!active) return;
      warm.current++;
      touchShadows(600);
      invalidate();
      if (warm.current < ALL_EFFECTS) window.setTimeout(begin, 220);
    };
    if (glow) glow.prepare().then(begin, begin);
    else begin();
    return () => {
      active = false;
      glow?.dispose();
    };
  }, [glow, invalidate]);
  useEffect(() => {
    touchShadows();
    invalidate();
  }, [level, invalidate]);
  useEffect(() => () => {
    occlusionOn.value = reflectionOn.value = 0;
  }, []);

  // A positive priority hands drawing over from fiber to this function.
  useFrame(() => {
    const now = Math.min(level, warm.current);
    renderer.getDrawingBufferSize(size);
    eye.updateMatrixWorld();
    if (shadowsMoving() || seen.level !== now || !seen.size.equals(size) || !seen.view.equals(eye.matrixWorld)) {
      seen.level = now;
      seen.size.copy(size);
      seen.view.copy(eye.matrixWorld);
      const target = renderer.getRenderTarget();
      // The mirrored view has its own screen, so the occlusion picture does not fit it.
      occlusionOn.value = 0;
      if (now >= 1) mirror(renderer, scene, eye);
      if (now >= 2) creases.render(renderer, scene);
      renderer.setRenderTarget(target);
      reflectionOn.value = now >= 1 ? 1 : 0;
      occlusionOn.value = now >= 2 ? 1 : 0;
    }
    if (glow && now >= ALL_EFFECTS) glow.render();
    else renderer.render(scene, eye);
  }, 1);
  return null;
}
