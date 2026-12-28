import { useMemo } from "react";
import { useLoader } from "@react-three/fiber";
import * as THREE from "three";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import type { CustomAsset } from "../domain/types";
import { ghostMaterial } from "./materials";
import { SOLID } from "./screen";
import { touchShadows } from "./shadows";

const noRaycast = () => null;

function CenteredModel({ object, ghost }: { object: THREE.Object3D; ghost: boolean }) {
  const model = useMemo(() => {
    const copy = object.clone(true);
    const bounds = new THREE.Box3().setFromObject(copy);
    const size = bounds.getSize(new THREE.Vector3());
    const center = bounds.getCenter(new THREE.Vector3());
    const scale = 1.45 / Math.max(size.x, size.y, size.z, .001);
    copy.scale.multiplyScalar(scale);
    copy.position.multiplyScalar(scale).addScaledVector(center, -scale);
    copy.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = mesh.receiveShadow = !ghost;
      if (!ghost) mesh.layers.enable(SOLID);
      if (ghost) {
        mesh.material = ghostMaterial();
        mesh.raycast = noRaycast;
      }
    });
    touchShadows();
    // The wrapper keeps the model's own root transform intact.
    return new THREE.Group().add(copy);
  }, [object, ghost]);
  return <primitive object={model} dispose={null} />;
}

type Upload = { url: string; ghost: boolean };
const GlbModel = ({ url, ghost }: Upload) => <CenteredModel object={useLoader(GLTFLoader, url).scene} ghost={ghost} />;
const ObjModel = ({ url, ghost }: Upload) => <CenteredModel object={useLoader(OBJLoader, url)} ghost={ghost} />;
const FbxModel = ({ url, ghost }: Upload) => <CenteredModel object={useLoader(FBXLoader, url)} ghost={ghost} />;

/** A model file the user added. Loaded on demand: most projects have none. */
export default function ImportedModel({ asset, ghost }: { asset: CustomAsset; ghost: boolean }) {
  const url = asset.dataUrl!;
  if (asset.format === "glb") return <GlbModel url={url} ghost={ghost} />;
  if (asset.format === "obj") return <ObjModel url={url} ghost={ghost} />;
  return <FbxModel url={url} ghost={ghost} />;
}
