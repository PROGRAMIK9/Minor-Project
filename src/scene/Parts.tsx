import { Component, lazy, memo, Suspense, useMemo, useRef } from "react";
import type { ReactNode } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { ComponentEntity, ComponentType, Vec3 } from "../domain/types";
import { variantFor } from "../domain/materials";
import { useStore } from "../state/stores";
import { builtInPieces, elbowPath, useModel } from "./models";
import { bodyMaterial, flowMaterial, ghostMaterial, FLOOR, MARK, MARK_SOFT, outlineMaterial, trimMaterial } from "./materials";
import { componentEuler } from "../domain/placement";
import { TornBody } from "./Burst";
import { solidLayers } from "./screen";
import { touchShadows } from "./shadows";

const ImportedModel = lazy(() => import("./Uploads"));

export type Highlight = "selected" | "hover" | null;
export const noRaycast = () => null;

/** The slot that takes the component's material. */
const BODY_SLOT: Record<ComponentType, string> = {
  pipe: "PVC", "curved-pipe": "PVC", valve: "Brass", tap: "Chrome", tank: "Steel", custom: "Steel",
};

const ORIGIN: Vec3 = [0, 0, 0];

type Look = { component: ComponentEntity; ghost: boolean; highlight: Highlight };
/** `at` replaces the pivot, in the frame of the part. */
type Motion = { rotation?: Vec3; scale?: Vec3; at?: Vec3 };

/** Damps a moving part toward its pose; keeps drawing only while it moves. */
function Moving({ pose, pivot, children }: { pose: Motion; pivot: THREE.Vector3; children: ReactNode }) {
  const ref = useRef<THREE.Group>(null);
  const started = useRef(false);
  useFrame(({ invalidate }, dt) => {
    const group = ref.current;
    if (!group) return;
    const step = started.current ? Math.min(dt, 1 / 30) : 100;
    started.current = true;
    let busy = false;
    const settle = (now: number, goal: number) => {
      if (Math.abs(goal - now) < .001) return goal;
      busy = true;
      return THREE.MathUtils.damp(now, goal, 9, step);
    };
    const [rx, ry, rz] = pose.rotation ?? [0, 0, 0];
    const [sx, sy, sz] = pose.scale ?? [1, 1, 1];
    group.rotation.set(settle(group.rotation.x, rx), settle(group.rotation.y, ry), settle(group.rotation.z, rz));
    group.scale.set(settle(group.scale.x, sx), settle(group.scale.y, sy), settle(group.scale.z, sz));
    const [x, y, z] = pose.at ?? [pivot.x, pivot.y, pivot.z];
    group.position.set(settle(group.position.x, x), settle(group.position.y, y), settle(group.position.z, z));
    if (busy) {
      touchShadows(200);
      invalidate();
    }
  });
  return <group ref={ref}>{children}</group>;
}

function Model(
  { name, look, position = ORIGIN, scale = [1, 1, 1], turned = false, poses, fits }: {
    name: string;
    look: Look;
    position?: Vec3;
    scale?: Vec3;
    turned?: boolean;
    poses?: Record<string, Motion>;
    /** Scale of single nodes that must not take the scale of the whole model. */
    fits?: Record<string, Vec3>;
  },
) {
  const model = useModel(name);
  // Nothing while loading; the built-in shape only if the file is unavailable.
  const pieces = model === null ? builtInPieces(name) : model;
  const { component: c, ghost, highlight } = look;
  if (!pieces) return null;
  const nodes = new Map<string, typeof pieces>();
  pieces.forEach((p) => nodes.set(p.node, [...(nodes.get(p.node) ?? []), p]));
  return (
    <group position={position} rotation-y={turned ? Math.PI : 0}>
      {[...nodes].map(([node, parts]) => {
        const meshes = parts.map((p, i) => {
          const material = ghost
            ? ghostMaterial()
            : p.slot === "PVC" || p.slot === BODY_SLOT[c.type]
            ? bodyMaterial(c.material, c.burst ? "normal" : c.status)
            : trimMaterial(p.slot);
          return (
            <group key={i}>
              <mesh
                geometry={p.geometry}
                material={material}
                castShadow={!ghost && !material.transparent}
                receiveShadow
                layers={ghost ? undefined : solidLayers}
                raycast={ghost ? noRaycast : undefined}
              />
              {highlight && !ghost && (
                <mesh geometry={p.geometry} material={outlineMaterial(highlight)} raycast={noRaycast} />
              )}
            </group>
          );
        });
        const pose = poses?.[node];
        const fit = fits?.[node] ?? scale;
        const pivot = parts[0].pivot.clone().multiply(new THREE.Vector3(...fit));
        const shape = <group scale={fit}>{meshes}</group>;
        return pose
          ? <Moving key={node} pose={pose} pivot={pivot}>{shape}</Moving>
          : <group key={node} position={pivot}>{shape}</group>;
      })}
    </group>
  );
}

/** Straight pipe between two points on the X axis: fixed ends, stretched middle. */
function Pipe({ look, k, from, to }: { look: Look; k: number; from: number; to: number }) {
  const span = Math.max(.02, to - from);
  const end = span >= .21 * k ? k : span * .49 / .105;
  return (
    <>
      <Model name="pipe_end" look={look} position={[from, 0, 0]} scale={[end, k, k]} />
      <Model name="pipe_end" look={look} position={[to, 0, 0]} scale={[end, k, k]} turned />
      {look.component.burst && !look.ghost ? <TornBody component={look.component} from={from + .1 * end} to={to - .1 * end} /> : <Model
        name="pipe_middle"
        look={look}
        position={[(from + to) / 2, 0, 0]}
        scale={[Math.max(.001, span - .21 * end), k, k]}
      />}
    </>
  );
}

const elbowFile = (k: number) =>
  k < .8 ? "elbow_90_dn15" : k < .95 ? "elbow_90_dn20" : k < 1.1 ? "elbow_90" : k < 1.3 ? "elbow_90_dn32" : "elbow_90_dn40";

const share = (value: number, limit: number) => THREE.MathUtils.clamp(value / Math.max(1, limit), 0, 1);

/** A blown-off lever comes to rest on the floor beside the valve. */
function leverOnFloor(c: ComponentEntity): Motion {
  const turn = new THREE.Quaternion().setFromEuler(componentEuler(c)).invert();
  const at = new THREE.Vector3(.35, FLOOR + .03 - c.position[1], .75).applyQuaternion(turn);
  const flat = new THREE.Euler().setFromQuaternion(turn.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, .9, 0))));
  return { at: [at.x, at.y, at.z], rotation: [flat.x, flat.y, flat.z] };
}

/** The visible shape of a component in its own frame. */
export const PartShape = memo(function PartShape({ component: c, ghost = false, highlight = null }: {
  component: ComponentEntity;
  ghost?: boolean;
  highlight?: Highlight;
}) {
  const look: Look = { component: c, ghost, highlight };
  const k = variantFor(c.diameter).scale;
  const asset = useStore((s) => s.customAssets.find((a) => a.id === c.customAssetId));
  const supply = useStore((s) => s.pressure);
  const opening = c.open ? THREE.MathUtils.clamp(c.opening ?? 1, 0, 1) : 0;
  const lever: Motion = { rotation: [0, -(1 - opening) * Math.PI / 2, 0] };
  switch (c.type) {
    case "pipe": {
      const xs = c.ports.map((p) => p.position[0]);
      return <Pipe look={look} k={k} from={Math.min(-.05, ...xs)} to={Math.max(.05, ...xs)} />;
    }
    case "curved-pipe":
      return c.burst && !ghost
        ? (
          <>
            <Model name="pipe_end" look={look} position={[-.62, 0, 0]} scale={[k, k, k]} />
            <group position={[0, 0, -.62]} rotation-y={-Math.PI / 2}><Model name="pipe_end" look={look} scale={[k, k, k]} /></group>
            <TornBody component={c} />
          </>
        )
        : <Model name={elbowFile(k)} look={look} />;
    case "valve":
      return <Model name="valve" look={look} scale={[1, k, k]} poses={{ valve_lever: c.burst && !ghost ? leverOnFloor(c) : lever }} fits={{ valve_lever: [k, k, k] }} />;
    case "tap":
      return <Model name="tap" look={look} poses={{ tap_handle: lever }} />;
    case "tank":
      return <Model name="tank" look={look} poses={{ tank_level: { scale: [1, Math.max(.04, share(supply, c.maxPressure)), 1] } }} />;
    case "custom": {
      if (asset?.dataUrl && asset.format) {
        const box = <PlainFitting look={look} />;
        return (
          <ModelBoundary key={asset.id} fallback={box}>
            <Suspense fallback={box}>
              <ImportedModel asset={asset} ghost={ghost} />
              {highlight && <HighlightBox kind={highlight} />}
            </Suspense>
          </ModelBoundary>
        );
      }
      if (/gauge|meter/i.test(`${c.name} ${asset?.name ?? ""}`)) {
        const angle = (.5 - share(c.pressure, c.maxPressure)) * 1.5 * Math.PI;
        return (
          <>
            <Pipe look={look} k={k} from={-1} to={1} />
            <Model
              name="gauge"
              look={look}
              scale={[k, k, k]}
              poses={{
                gauge_needle_front: { rotation: [0, 0, angle] },
                gauge_needle_back: { rotation: [0, 0, -angle] },
              }}
            />
          </>
        );
      }
      return <PlainFitting look={look} />;
    }
  }
});

const unitBox = new THREE.BoxGeometry(1, 1, 1);

/** An inline housing for custom parts without a model of their own. */
function PlainFitting({ look }: { look: Look }) {
  const { component: c, ghost, highlight } = look;
  return (
    <>
      <Pipe look={look} k={variantFor(c.diameter).scale} from={-1} to={1} />
      <mesh
        geometry={unitBox}
        scale={[.8, .45, .45]}
        material={ghost ? ghostMaterial() : bodyMaterial(c.material, c.status)}
        castShadow={!ghost}
        layers={ghost ? undefined : solidLayers}
        raycast={ghost ? noRaycast : undefined}
      />
      {highlight && <mesh geometry={unitBox} scale={[.85, .5, .5]} material={outlineMaterial(highlight)} raycast={noRaycast} />}
    </>
  );
}

const HighlightBox = ({ kind }: { kind: "selected" | "hover" }) => {
  const edges = useMemo(() => new THREE.EdgesGeometry(new THREE.BoxGeometry(1.55, 1.55, 1.55)), []);
  return (
    <lineSegments geometry={edges} raycast={noRaycast}>
      <lineBasicMaterial color={kind === "selected" ? MARK : MARK_SOFT} toneMapped={false} />
    </lineSegments>
  );
};

// ---- Models uploaded by the user --------------------------------------------------------------

/** A broken upload must not take the whole scene down. */
class ModelBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: Error) {
    console.warn("This uploaded model could not be displayed.", error);
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

// ---- Water moving through a part ----------------------------------------------------------------

const tubes = new Map<string, { geometry: THREE.TubeGeometry; length: number }>();
function tube(kind: "straight" | "elbow", radius: number, length: number) {
  const key = `${kind}:${radius.toFixed(3)}:${length.toFixed(2)}`;
  let entry = tubes.get(key);
  if (!entry) {
    const path: THREE.Curve<THREE.Vector3> = kind === "elbow"
      ? elbowPath()
      : new THREE.LineCurve3(new THREE.Vector3(-length / 2, 0, 0), new THREE.Vector3(length / 2, 0, 0));
    entry = {
      geometry: new THREE.TubeGeometry(path, kind === "elbow" ? 40 : 2, radius, 24),
      length: path.getLength(),
    };
    tubes.set(key, entry);
  }
  return entry;
}

/** Streaks of water on pipes and elbows that travel away from the port where water enters. */
export const PartFlow = memo(function PartFlow({ component: c, entry }: { component: ComponentEntity; entry: string }) {
  if (c.type !== "pipe" && c.type !== "curved-pipe") return null;
  const glass = c.material === "Glass";
  const radius = (glass ? .096 : .1285) * variantFor(c.diameter).scale;
  const xs = c.ports.map((p) => p.position[0]);
  const from = Math.min(...xs), to = Math.max(...xs);
  const inset = .115;
  const { geometry, length } = c.type === "pipe"
    ? tube("straight", radius, Math.max(.1, to - from - 2 * inset))
    : tube("elbow", radius, 0);
  const port = c.ports.find((p) => p.id === entry);
  // Tubes start at the low-X end of a pipe and at the -X inlet of an elbow.
  const startsHere = c.type === "pipe" ? port?.position[0] === from : (port?.position[2] ?? 0) > -.3;
  return (
    <mesh
      geometry={geometry}
      material={flowMaterial(length, startsHere ? 1 : -1, glass)}
      position={[c.type === "pipe" ? (from + to) / 2 : 0, 0, 0]}
      raycast={noRaycast}
      renderOrder={2}
    />
  );
});
