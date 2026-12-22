import { Component, createContext, useContext, useEffect, useMemo, useState } from "react";
import { useFrame, useLoader } from "@react-three/fiber";
import { useRef } from "react";
import * as THREE from "three";
import type {
  ErrorInfo,
  MouseEvent as ReactMouseEvent,
  ReactNode,
} from "react";
import { Canvas, ThreeEvent, useThree } from "@react-three/fiber";
import {
  Grid,
  Html,
  OrbitControls,
  Outlines,
  PerformanceMonitor,
  PerspectiveCamera,
} from "@react-three/drei";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import { initials, inkOn, usePresence } from "../services/presence";
import { useStore } from "../state/stores";
import type {
  ComponentEntity,
  ComponentType,
  CustomAsset,
} from "../domain/types";
import { snapPlacement } from "../domain/placement";
import { materialPreset, variantFor } from "../domain/materials";
import { detectLowEndDevice, segments } from "./quality";
import {
  cividis,
  metricOf,
  PostEffects,
  rangeOf,
  Spray,
  StudioLighting,
  VIEW_LABELS,
  VIEW_UNITS,
  WaterArc,
  WaterCore,
  FluidContext,
  GasPlume,
} from "./look";
import type { ViewMode } from "./look";
import { networkFluid } from "../domain/catalog";

/** The active view and the value range it colours over, shared by every part. */
const ViewContext = createContext<{ view: ViewMode; min: number; max: number }>({
  view: "material",
  min: 0,
  max: 1,
});
import type { PlacementProbe } from "../domain/placement";

function CenteredModel({ object }: { object: THREE.Object3D }) {
  const model = useMemo(() => {
    const copy = object.clone(true);
    const bounds = new THREE.Box3().setFromObject(copy);
    const size = bounds.getSize(new THREE.Vector3());
    const center = bounds.getCenter(new THREE.Vector3());
    const scale = 1.45 / Math.max(size.x, size.y, size.z, 0.001);
    copy.scale.multiplyScalar(scale);
    copy.position.addScaledVector(center, -scale);
    copy.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
      }
    });
    return copy;
  }, [object]);
  return <primitive object={model} />;
}

function ImportedModel({ asset }: { asset: CustomAsset }) {
  if (!asset.dataUrl || !asset.format) return null;
  if (asset.format === "glb") return <GlbModel url={asset.dataUrl} />;
  if (asset.format === "obj") return <ObjModel url={asset.dataUrl} />;
  return <FbxModel url={asset.dataUrl} />;
}
function GlbModel({ url }: { url: string }) {
  const result = useLoader(GLTFLoader, url);
  return <CenteredModel object={result.scene} />;
}
function ObjModel({ url }: { url: string }) {
  const object = useLoader(OBJLoader, url);
  return <CenteredModel object={object} />;
}
function FbxModel({ url }: { url: string }) {
  const object = useLoader(FBXLoader, url);
  return <CenteredModel object={object} />;
}

function ComponentMesh(
  { component: c, ghost = false }: {
    component: ComponentEntity;
    ghost?: boolean;
  },
) {
  const selected = useStore((s) => s.selected === c.id);
  const setSelected = useStore((s) => s.setSelected);
  const remove = useStore((s) => s.remove);
  const move = useStore((s) => s.move);
  const placing = useStore((s) => s.placing);
  const connectionMode = useStore((s) => s.connectionMode);
  const connect = useStore((s) => s.connect);
  const place = useStore((s) => s.place);
  const rotate = useStore((s) => s.rotate);
  const low = useStore((s) => s.resolvedQuality === "low");
  const exploding = useStore((s) => s.explode > 0);
  const seg = (n: number) => segments(n, low);
  // Configurator: the chosen material sets the PBR look, the size variant
  // sets the bore. Status colours still override so faults stay visible.
  const look = materialPreset(c.material);
  const bore = variantFor(c.diameter).scale;
  const { view, min, max } = useContext(ViewContext);
  const running = useStore((s) => s.running);
  const setHovered = useStore((s) => s.setHovered);
  // Status no longer repaints the part: an outline marks it, so copper still
  // looks like copper. Results views tint by the solved value instead.
  const metric = metricOf(c, view);
  const tinted = !ghost && metric !== undefined && c.type !== "tank";
  const xray = !ghost && view === "water";
  const color = ghost
    ? "#a7ed70"
    : tinted
    ? `#${cividis((metric - min) / (max - min || 1)).getHexString()}`
    : look.color;
  const surface = {
    color,
    metalness: ghost ? .2 : tinted ? .1 : look.metalness,
    roughness: tinted ? .5 : look.roughness,
    transparent: ghost || xray || look.opacity < 1,
    opacity: ghost ? .5 : xray ? .18 : look.opacity,
    depthWrite: !(xray || look.opacity < 1),
    envMapIntensity: 1.1,
  };
  const outline = !ghost && (c.status === "failed" || c.status === "warning")
    ? <Outlines thickness={.035} color={c.status === "failed" ? "#ff4d5e" : "#ffb648"} />
    : null;
  // Water shows wherever the shell can be seen through: the water view, or glass.
  const showWater = !ghost && running && c.flow > 0 &&
    (xray || look.opacity < 1);
  const waterSpeed = (c.velocity ?? .2) * (c.flowDirection ?? 1);
  const uploadedAsset = useStore((s) =>
    s.customAssets.find((asset) => asset.id === c.customAssetId)
  );
  const down = (e: ThreeEvent<PointerEvent>) => {
    if (ghost) return;
    if (connectionMode) {
      e.stopPropagation();
      const first = useStore.getState().selected;
      if (first) connect(first, c.id);
      else setSelected(c.id);
      return;
    }
    if (placing) {
      // The canvas-level handler places the ghost; don't select or drag.
      e.stopPropagation();
      return;
    }
    // Let the containing scene group start the drag for selected components.
    setSelected(c.id);
  };
  return (
    <group
      position={c.position}
      rotation={c.rotation3 ?? [0, c.rotation, 0]}
      onPointerDown={down}
      onPointerOver={ghost ? undefined : (e) => {
        e.stopPropagation();
        setHovered(c.id);
      }}
      onPointerOut={ghost ? undefined : () => setHovered(null)}
    >
      {c.type === "pipe" && (
        <group scale={[1, bore, bore]}>
          <mesh castShadow rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[.15, .15, 1.9, seg(24), 1, true]} />
            <meshStandardMaterial {...surface} side={THREE.DoubleSide} />
            {outline}
          </mesh>
          {!xray && (
            <mesh rotation={[0, 0, Math.PI / 2]}>
              <cylinderGeometry args={[.115, .115, 1.86, seg(20), 1, true]} />
              <meshStandardMaterial color="#161f20" side={THREE.DoubleSide} />
            </mesh>
          )}
          {showWater && (
            <group rotation={[0, 0, Math.PI / 2]}>
              <WaterCore length={1.86} speed={waterSpeed} radius={.1} low={low} />
            </group>
          )}
          {[-.95, .95].map((x) => (
            <mesh key={x} position={[x, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
              <torusGeometry args={[.15, .035, 6, seg(24)]} />
              <meshStandardMaterial color="#c1cecc" metalness={.8} />
            </mesh>
          ))}
        </group>
      )}
      {c.type === "curved-pipe" && (
        <group rotation={[0, Math.PI / 2, 0]}>
          <mesh castShadow rotation={[0, 0, 0]}>
            <torusGeometry args={[.62, .15 * bore, seg(18), seg(32), Math.PI / 2]} />
            <meshStandardMaterial {...surface} side={THREE.DoubleSide} />
            {outline}
          </mesh>
          {!xray && (
            <mesh rotation={[0, 0, 0]}>
              <torusGeometry args={[.62, .115 * bore, seg(14), seg(32), Math.PI / 2]} />
              <meshStandardMaterial color="#161f20" side={THREE.DoubleSide} />
            </mesh>
          )}
          {showWater && (
            <WaterArc radius={.62} tube={.1 * bore} speed={waterSpeed} low={low} />
          )}
          <mesh position={[.62, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
            <torusGeometry args={[.15 * bore, .03, 6, seg(20)]} />
            <meshStandardMaterial color="#c1cecc" metalness={.8} />
          </mesh>
          <mesh position={[0, 0, -.62]}>
            <torusGeometry args={[.15 * bore, .03, 6, seg(20)]} />
            <meshStandardMaterial color="#c1cecc" metalness={.8} />
          </mesh>
        </group>
      )}
      {c.type === "valve" && (
        <>
          <mesh
            castShadow
            rotation={[0, 0, Math.PI / 2]}
            scale={[bore, 1, bore]}
          >
            <cylinderGeometry args={[.15, .15, .78, seg(16)]} />
            <meshStandardMaterial {...surface} />
            {outline}
          </mesh>
          {showWater && (
            <group rotation={[0, 0, Math.PI / 2]} scale={[bore, 1, bore]}>
              <WaterCore length={.74} speed={waterSpeed} radius={.1} low={low} />
            </group>
          )}
          <mesh position={[0, .3, 0]} castShadow>
            <boxGeometry args={[.08, .55, .08]} />
            <meshStandardMaterial color="#e8ba6b" metalness={.65} roughness={.35} />
          </mesh>
          {/* A quarter-turn lever: in line with the pipe when open, across it when shut. */}
          <group
            position={[0, .6, 0]}
            rotation={[0, (c.open ? 1 - c.opening : 1) * Math.PI / 2, 0]}
          >
            <mesh position={[.22, 0, 0]} castShadow>
              <boxGeometry args={[.46, .05, .09]} />
              <meshStandardMaterial color={c.open ? "#d23c3c" : "#8d2a2a"} roughness={.45} />
            </mesh>
          </group>
        </>
      )}
      {c.type === "tank" && (
        <>
          <mesh position={[0, .25, 0]} castShadow>
            <cylinderGeometry args={[.48, .48, 1.35, seg(32)]} />
            <meshStandardMaterial {...surface} />
            {outline}
          </mesh>
          <mesh position={[0, .94, 0]}>
            <cylinderGeometry args={[.48, .48, .08, 32]} />
            <meshStandardMaterial color="#bcc7c4" metalness={.8} />
          </mesh>
          <mesh position={[0, -.46, 0]}>
            <cylinderGeometry args={[.48, .48, .08, 32]} />
            <meshStandardMaterial color="#546969" metalness={.7} />
          </mesh>
          <mesh position={[.5, .25, 0]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[.13, .13, .18, 16]} />
            <meshStandardMaterial color="#94aaa6" metalness={.75} />
          </mesh>
        </>
      )}
      {c.type === "tap" && (
        <group>
          <mesh position={[0, .04, 0]} castShadow>
            <cylinderGeometry args={[.09, .09, .56, seg(12)]} />
            <meshStandardMaterial {...surface} />
            {outline}
          </mesh>
          <mesh
            position={[.13, .27, 0]}
            rotation={[0, 0, Math.PI / 2]}
            castShadow
          >
            <cylinderGeometry args={[.07, .07, .35, 12]} />
            <meshStandardMaterial color="#d5e4e1" metalness={.9} />
          </mesh>
          <mesh position={[.13, .08, 0]}>
            <torusGeometry args={[.1, .018, 8, 20]} />
            <meshStandardMaterial color="#b5ceca" metalness={.9} />
          </mesh>
          <mesh position={[.13, .27, 0]} rotation={[0, 0, Math.PI / 2]}>
            <torusGeometry args={[.085, .016, 8, 20]} />
            <meshStandardMaterial
              color={c.open ? "#b5ceca" : "#c97870"}
              metalness={.8}
            />
          </mesh>
          <mesh position={[.13, .27, 0]} rotation={[0, 0, Math.PI / 2]}>
            <boxGeometry args={[.035, .18, .035]} />
            <meshStandardMaterial
              color={c.open ? "#a6e97a" : "#ef7872"}
              metalness={.4}
            />
          </mesh>
        </group>
      )}
      {c.type === "tee" && (
        <group scale={[1, bore, bore]}>
          <mesh castShadow rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[.15, .15, .9, seg(20), 1, true]} />
            <meshStandardMaterial {...surface} side={THREE.DoubleSide} />
            {outline}
          </mesh>
          <mesh castShadow position={[0, 0, -.225]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[.15, .15, .45, seg(20), 1, true]} />
            <meshStandardMaterial {...surface} side={THREE.DoubleSide} />
          </mesh>
          {/* Collars ring each end: a torus's axis is Z, so the run's turn about Y. */}
          {([[-.45, 0, 0, Math.PI / 2], [.45, 0, 0, Math.PI / 2], [0, 0, -.45, 0]] as const).map(
            ([x, y, z, ry], i) => (
              <mesh key={i} position={[x, y, z]} rotation={[0, ry, 0]}>
                <torusGeometry args={[.15, .035, 6, seg(20)]} />
                <meshStandardMaterial color="#c1cecc" metalness={.8} roughness={.3} />
              </mesh>
            ),
          )}
          {showWater && (
            <>
              <group rotation={[0, 0, Math.PI / 2]}>
                <WaterCore length={.86} speed={waterSpeed} radius={.1} low={low} />
              </group>
              <group position={[0, 0, -.225]} rotation={[Math.PI / 2, 0, 0]}>
                <WaterCore length={.43} speed={Math.abs(waterSpeed)} radius={.1} low={low} />
              </group>
            </>
          )}
        </group>
      )}
      {(c.type === "check-valve" || c.type === "flow-meter") && (
        <group scale={[1, bore, bore]}>
          <mesh castShadow rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[.14, .14, c.type === "check-valve" ? .8 : .84, seg(18)]} />
            <meshStandardMaterial {...surface} />
            {outline}
          </mesh>
          {c.type === "check-valve"
            ? (
              <>
                <mesh position={[0, .12, 0]} castShadow>
                  <sphereGeometry args={[.13, seg(16), seg(10), 0, Math.PI * 2, 0, Math.PI / 2]} />
                  <meshStandardMaterial {...surface} />
                </mesh>
                {/* The arrow cast on the body: the only way water may pass. */}
                <mesh position={[.05, .02, .142]} rotation={[0, 0, -Math.PI / 2]}>
                  <coneGeometry args={[.05, .12, 3]} />
                  <meshStandardMaterial color="#1b2224" />
                </mesh>
                <mesh position={[-.07, .02, .142]} rotation={[0, 0, Math.PI / 2]}>
                  <boxGeometry args={[.025, .16, .01]} />
                  <meshStandardMaterial color="#1b2224" />
                </mesh>
              </>
            )
            : (
              <>
                <mesh position={[0, .2, 0]} castShadow>
                  <boxGeometry args={[.3, .14, .22]} />
                  <meshStandardMaterial color="#20282b" roughness={.6} />
                </mesh>
                <mesh position={[0, .2, .111]}>
                  <planeGeometry args={[.24, .09]} />
                  <meshBasicMaterial color="#9be7c4" toneMapped={false} />
                </mesh>
              </>
            )}
          {showWater && (
            <group rotation={[0, 0, Math.PI / 2]}>
              <WaterCore length={.78} speed={waterSpeed} radius={.1} low={low} />
            </group>
          )}
        </group>
      )}
      {c.type === "pressure-gauge" && (
        <group>
          <mesh position={[-.17, 0, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
            <cylinderGeometry args={[.05, .05, .26, seg(10)]} />
            <meshStandardMaterial {...surface} />
            {outline}
          </mesh>
          <mesh position={[0, .2, 0]} rotation={[Math.PI / 2, 0, 0]} castShadow>
            <cylinderGeometry args={[.24, .24, .09, seg(28)]} />
            <meshStandardMaterial {...surface} />
          </mesh>
          <mesh position={[0, .2, .047]}>
            <circleGeometry args={[.205, seg(28)]} />
            <meshStandardMaterial color="#f7f5ee" roughness={.5} />
          </mesh>
          {/* The needle sweeps 270 degrees over the gauge's range. */}
          <group
            position={[0, .2, .052]}
            rotation={[0, 0, Math.PI * .75 - Math.min(1, Math.max(0, c.pressure / Math.max(1, c.maxPressure))) * Math.PI * 1.5]}
          >
            <mesh position={[0, .08, 0]}>
              <boxGeometry args={[.012, .16, .004]} />
              <meshBasicMaterial color="#d4332b" />
            </mesh>
          </group>
          <mesh position={[0, -.02, 0]}>
            <cylinderGeometry args={[.05, .05, .2, seg(10)]} />
            <meshStandardMaterial {...surface} />
          </mesh>
        </group>
      )}
      {c.type === "cap" && (
        <group scale={[1, bore, bore]}>
          <mesh castShadow rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[.17, .17, .2, seg(18)]} />
            <meshStandardMaterial {...surface} />
            {outline}
          </mesh>
          <mesh position={[.1, 0, 0]} rotation={[0, 0, -Math.PI / 2]} scale={[1, .45, 1]}>
            <sphereGeometry args={[.17, seg(18), seg(8), 0, Math.PI * 2, 0, Math.PI / 2]} />
            <meshStandardMaterial {...surface} />
          </mesh>
        </group>
      )}
      {!ghost && running && (c.type === "pressure-gauge" || c.type === "flow-meter") && (
        <Html zIndexRange={[4, 0]} center position={[0, c.type === "pressure-gauge" ? .58 : .48, 0]}
          distanceFactor={9} style={{ pointerEvents: "none" }}>
          <span className="instrument-readout">
            {c.type === "pressure-gauge"
              ? `${c.pressure.toFixed(1)} psi`
              : `${c.flow.toFixed(2)} L/min`}
          </span>
        </Html>
      )}
      {!ghost && selected && !exploding && (
        <Html zIndexRange={[4, 0]}
          center
          position={[0, 1.03, 0]}
          distanceFactor={11}
          style={{ pointerEvents: "none" }}
        >
          <div
            className={`health-marker ${
              c.health !== undefined && c.health < 35
                ? "low"
                : c.health !== undefined && c.health < 65
                ? "mid"
                : ""
            }`}
          >
            <span>HEALTH {Math.round(c.health ?? 100)}%</span>
            <div className="health-track">
              <i
                style={{
                  width: `${Math.max(0, Math.min(100, c.health ?? 100))}%`,
                }}
              />
            </div>
          </div>
        </Html>
      )}
      {c.type === "custom" && uploadedAsset?.dataUrl
        ? <ImportedModel asset={uploadedAsset} />
        : c.type === "custom" && (
          <>
            <mesh castShadow>
              <boxGeometry args={[.8, .45, .45]} />
              <meshStandardMaterial {...surface} />
              {outline}
            </mesh>
            <mesh position={[-.5, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
              <cylinderGeometry args={[.13, .13, .2, 16]} />
              <meshStandardMaterial color="#b9c9c3" metalness={.7} />
            </mesh>
            <mesh position={[.5, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
              <cylinderGeometry args={[.13, .13, .2, 16]} />
              <meshStandardMaterial color="#b9c9c3" metalness={.7} />
            </mesh>
          </>
        )}
      {selected && !ghost && (
        <mesh position={[0, 0, 0]}>
          <sphereGeometry args={[.08, 12, 12]} />
          <meshBasicMaterial color="#b3ef77" />
        </mesh>
      )}
      {!ghost && view !== "material" && view !== "water" && c.flow > 0 &&
        (c.type === "pipe" || c.type === "valve") && (
        // Flow direction: the cone points the way the water runs.
        <mesh
          position={[0, .27 * bore, 0]}
          rotation={[0, 0, (c.flowDirection ?? 1) >= 0 ? -Math.PI / 2 : Math.PI / 2]}
        >
          <coneGeometry args={[.07, .16, 10]} />
          <meshBasicMaterial color="#f4f1e8" toneMapped={false} />
        </mesh>
      )}
      {!ghost && c.ports.map((p) => (
        <mesh key={p.id} position={p.position}>
          <sphereGeometry args={[.06, 10, 10]} />
          <meshBasicMaterial color="#70d8bd" />
        </mesh>
      ))}
      {ghost && (
        <mesh position={[0, 0, 0]}>
          <boxGeometry args={[2.2, .08, .08]} />
          <meshBasicMaterial color="#a7ed70" transparent opacity={.2} />
        </mesh>
      )}
      <group onPointerDown={down} />
    </group>
  );
}
function WaterFlow({ length }: { length: number }) {
  const ref = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    if (ref.current) {
      const t = (clock.elapsedTime * 1.8) % Math.max(.1, length);
      ref.current.position.y = -length / 2 + t;
    }
  });
  return (
    <group ref={ref}>
      {[-.07, 0, .07].map((x, i) => (
        <mesh key={i} position={[x, 0, 0]}>
          <sphereGeometry args={[.085, 12, 12]} />
          <meshBasicMaterial
            color={i === 1 ? "#a8edff" : "#50c5f6"}
            toneMapped={false}
          />
        </mesh>
      ))}
    </group>
  );
}
function Leak({ position }: { position: [number, number, number] }) {
  const ref = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    if (ref.current) {
      ref.current.position.y = position[1] - .12 -
        Math.abs(Math.sin(clock.elapsedTime * 3)) * .55;
    }
  });
  return (
    <group ref={ref} position={position}>
      <mesh>
        <sphereGeometry args={[.075, 10, 10]} />
        <meshBasicMaterial color="#75d9ff" transparent opacity={.9} />
      </mesh>
      <mesh position={[0, -.14, 0]}>
        <cylinderGeometry args={[.035, .012, .28, 8]} />
        <meshBasicMaterial color="#75d9ff" transparent opacity={.45} />
      </mesh>
    </group>
  );
}
function HandCursor({ position }: { position: THREE.Vector3 }) {
  const ref = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    if (ref.current) {
      ref.current.rotation.z = Math.sin(clock.elapsedTime * 4) * .08;
    }
  });
  return (
    <group ref={ref} position={position}>
      <mesh position={[0, .18, 0]} rotation={[0, 0, -.15]} castShadow>
        <capsuleGeometry args={[.075, .24, 5, 10]} />
        <meshStandardMaterial color="#ecc6a1" roughness={.72} />
      </mesh>
      <mesh position={[0, .34, 0]} castShadow>
        <sphereGeometry args={[.095, 12, 12]} />
        <meshStandardMaterial color="#ecc6a1" roughness={.7} />
      </mesh>
      <mesh position={[.055, .02, .01]} rotation={[0, 0, -.8]} castShadow>
        <capsuleGeometry args={[.04, .12, 4, 8]} />
        <meshStandardMaterial color="#d9ad8b" />
      </mesh>
    </group>
  );
}
/** Smoothly animated exploded-view factor (critically damped toward the target). */
function useExplodeFactor() {
  const target = useStore((s) => s.explode);
  const [k, setK] = useState(target);
  const current = useRef(target);
  useFrame((_, dt) => {
    if (Math.abs(current.current - target) < .001) {
      if (current.current !== target) {
        current.current = target;
        setK(target);
      }
      return;
    }
    // Exponential smoothing: x += (target − x)·(1 − e^(−λ·dt))
    current.current = THREE.MathUtils.damp(current.current, target, 7, dt);
    setK(current.current);
  });
  return k;
}

/** Feeds FPS, draw calls and triangles to the HUD twice a second. */
function PerfProbe({ dpr }: { dpr: number }) {
  const setPerf = useStore((s) => s.setPerf);
  const acc = useRef({ frames: 0, time: 0, fps: 0 });
  const { gl } = useThree();
  useFrame((_, dt) => {
    const a = acc.current;
    a.frames++;
    a.time += dt;
    if (a.time >= .5) {
      const fps = a.frames / a.time;
      a.fps = a.fps ? a.fps * .6 + fps * .4 : fps;
      setPerf({
        fps: Math.round(a.fps),
        calls: gl.info.render.calls,
        triangles: gl.info.render.triangles,
        dpr,
      });
      a.frames = 0;
      a.time = 0;
    }
  });
  return null;
}

/** A leak tag: what escapes, how much, and whether it can burn. */
function leakLabel(
  leak: { kind?: string; pressure: number; flow?: number; mass_flow?: number },
  fluid: ReturnType<typeof networkFluid>,
) {
  if (leak.kind === "break") return `BREAK · ${Math.round(leak.pressure)} PSI`;
  const name = fluid.group === "Water" ? "" : `${fluid.name.toUpperCase()} `;
  const amount = fluid.phase === "gas"
    ? `${(leak.mass_flow ?? 0).toFixed(leak.kind === "outlet" ? 2 : 1)} KG/H`
    : `${(leak.flow ?? 0).toFixed(leak.kind === "outlet" ? 1 : 0)} L/MIN`;
  if (leak.kind === "outlet") return `OUTLET · ${name}${amount}`;
  const gasWord = fluid.phase === "gas" && !/gas/i.test(fluid.name) ? "GAS " : "";
  return `${name}${gasWord}LEAK · ${amount}${fluid.flammable ? " · FLAMMABLE" : ""}`;
}

function SceneContents() {
  const realComponents = useStore((s) => s.components);
  const fluid = useContext(FluidContext);
  const lowQuality = useStore((s) => s.resolvedQuality === "low");
  const k = useExplodeFactor();
  const exploded = k > .01;
  // Exploded view: p' = p + s·k·(p − c), c = assembly centroid. Purely a view
  // transform; stored positions and connections are never changed.
  const components = useMemo(() => {
    if (!exploded || !realComponents.length) return realComponents;
    const c = realComponents.reduce(
      (acc, x) => acc.add(new THREE.Vector3(...x.position)),
      new THREE.Vector3(),
    ).divideScalar(realComponents.length);
    const spread = .85;
    return realComponents.map((x) => {
      const p = new THREE.Vector3(...x.position);
      const offset = p.clone().sub(c).multiplyScalar(spread * k);
      // Lift parts slightly so stacked joints separate vertically too.
      offset.y += k * .45;
      const out = p.add(offset);
      return { ...x, position: [out.x, out.y, out.z] as [number, number, number] };
    });
  }, [realComponents, exploded, k]);
  const running = useStore((s) => s.running);
  const pressure = useStore((s) => s.pressure);
  const leaks = useStore((s) => s.leaks);
  const view = useStore((s) => s.view);
  const viewRange = useMemo(
    () => ({ view, ...rangeOf(realComponents, view) }),
    [view, realComponents],
  );
  const placing = useStore((s) => s.placing);
  const selected = useStore((s) => s.selected);
  const connections = useStore((s) => s.connections);
  const connectionMode = useStore((s) => s.connectionMode);
  const disconnect = useStore((s) => s.disconnect);
  const [probe, setProbe] = useState<PlacementProbe>({
    kind: "point",
    point: [0, .2, 0],
  });
  const ghostPosition = probe.point;
  const rotation3 = useStore((s) => s.placementRotation3);
  const setPlacementRotation3 = useStore((s) => s.setPlacementRotation3);
  const [dragging, setDragging] = useState(false);
  // When a drag ends near a free port, close the gap and join it.
  const wasDragging = useRef(false);
  useEffect(() => {
    const id = useStore.getState().selected;
    if (wasDragging.current && !dragging && id) useStore.getState().magnet(id);
    wasDragging.current = dragging;
  }, [dragging]);
  const [handPosition, setHandPosition] = useState(new THREE.Vector3(0, 0, 0));
  const setSelected = useStore((s) => s.setSelected);
  const move = useStore((s) => s.move);
  const remove = useStore((s) => s.remove);
  const rotate = useStore((s) => s.rotate);
  const setRotation3 = useStore((s) => s.setRotation3);
  const { camera, gl } = useThree();
  const controls = useThree((s) => s.controls) as
    | { target: THREE.Vector3 }
    | null;
  // Mouse-driven placement: the ghost floats at `depth` along the mouse ray.
  // Mouse left/right/up/down moves it on screen; the wheel pushes it farther
  // or pulls it nearer. A click (without dragging) places it.
  const placementRef = useRef({
    depth: 12,
    ndc: new THREE.Vector2(),
    down: null as null | { x: number; y: number },
  });
  useEffect(() => {
    if (!placing) return;
    const element = gl.domElement;
    const state = placementRef.current;
    const target = controls?.target ?? new THREE.Vector3();
    state.depth = camera.position.distanceTo(target);
    const raycaster = new THREE.Raycaster();
    const update = () => {
      raycaster.setFromCamera(state.ndc, camera);
      const { origin, direction } = raycaster.ray;
      const point = origin.clone().addScaledVector(direction, state.depth);
      const step = .25;
      const snapped: [number, number, number] = [
        Math.round(point.x / step) * step,
        Math.max(.15, Math.round(point.y / step) * step),
        Math.round(point.z / step) * step,
      ];
      setProbe({
        kind: "ray",
        origin: [origin.x, origin.y, origin.z],
        direction: [direction.x, direction.y, direction.z],
        point: snapped,
      });
    };
    const toNdc = (e: PointerEvent | WheelEvent) => {
      const rect = element.getBoundingClientRect();
      state.ndc.set(
        (e.clientX - rect.left) / rect.width * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1,
      );
    };
    const onMove = (e: PointerEvent) => {
      toNdc(e);
      update();
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      toNdc(e);
      state.depth = THREE.MathUtils.clamp(
        state.depth * (1 + Math.sign(e.deltaY) * .08),
        2,
        60,
      );
      update();
    };
    const onDown = (e: PointerEvent) => {
      state.down = e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
    };
    const onUp = (e: PointerEvent) => {
      const down = state.down;
      state.down = null;
      if (!down || e.button !== 0) return;
      // Treat it as a click only if the mouse barely moved (otherwise it was an orbit drag).
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return;
      toNdc(e);
      update();
      const s = useStore.getState();
      if (!s.placing) return;
      raycaster.setFromCamera(state.ndc, camera);
      const { origin, direction } = raycaster.ray;
      const point = origin.clone().addScaledVector(direction, state.depth);
      s.place(s.placing, {
        kind: "ray",
        origin: [origin.x, origin.y, origin.z],
        direction: [direction.x, direction.y, direction.z],
        point: [
          Math.round(point.x * 4) / 4,
          Math.max(.15, Math.round(point.y * 4) / 4),
          Math.round(point.z * 4) / 4,
        ],
      }, s.placementRotation3[1], s.placementRotation3);
    };
    element.addEventListener("pointermove", onMove);
    element.addEventListener("wheel", onWheel, { passive: false });
    element.addEventListener("pointerdown", onDown);
    element.addEventListener("pointerup", onUp);
    return () => {
      element.removeEventListener("pointermove", onMove);
      element.removeEventListener("wheel", onWheel);
      element.removeEventListener("pointerdown", onDown);
      element.removeEventListener("pointerup", onUp);
    };
  }, [placing, camera, gl, controls]);
  const activeCustom = useStore((s) => s.activeCustom);
  const preview = placing === "custom"
    ? {
      id: "ghost",
      type: "custom" as const,
      name: activeCustom?.name ?? "Custom preview",
      customAssetId: activeCustom?.id,
      position: ghostPosition,
      rotation: rotation3[1],
      rotation3,
      material: activeCustom?.material ?? "Steel",
      diameter: .25,
      length: 1,
      maxPressure: activeCustom?.maxPressure ?? 100,
      pressureLoss: 0,
      flowResistance: 1,
      open: true,
      opening: 1,
      ports: [],
      status: "normal" as const,
      pressure: 0,
      flow: 0,
    }
    : placing
    ? components.find((c) => c.type === placing) ?? {
      id: "ghost",
      type: placing,
      name: "Preview",
      position: ghostPosition,
      rotation: rotation3[1],
      rotation3,
      material: "PVC",
      diameter: .25,
      length: 2,
      maxPressure: 70,
      pressureLoss: 0,
      flowResistance: 1,
      open: true,
      opening: 1,
      ports: [],
      status: "normal" as const,
      pressure: 0,
      flow: 0,
    }
    : null;
  const base = preview;
  useEffect(() => {
    const keyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLElement &&
        ["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName)
      ) return;
      if (
        e.key.toLowerCase() === "q" || e.key.toLowerCase() === "e" ||
        e.key.toLowerCase() === "r"
      ) {
        const axis = document.body.dataset.rotateAxis ?? "y";
        const i = axis === "x" ? 0 : axis === "y" ? 1 : 2;
        if (placing) {
          const r: [number, number, number] = [
            ...useStore.getState().placementRotation3,
          ];
          r[i] += Math.PI / 2;
          setPlacementRotation3(r);
        } else if (selected) {
          const c = components.find((x) => x.id === selected);
          if (c) {
            const r: [number, number, number] = c.rotation3
              ? [...c.rotation3]
              : [0, c.rotation, 0];
            r[i] += Math.PI / 2;
            setRotation3(selected, r);
          }
        }
      }
      if (e.key === "Escape") {
        useStore.getState().setPlacing(null);
        setDragging(false);
      }
      if ((e.key === "Delete" || e.key === "Backspace") && selected) {
        e.preventDefault();
        remove(selected);
      }
      if (
        selected &&
        ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "w", "W", "s", "S"]
          .includes(e.key)
      ) {
        const c = realComponents.find((x) => x.id === selected);
        if (c && !exploded) {
          e.preventDefault();
          const axis = document.body.dataset.moveAxis;
          const p: [number, number, number] = [...c.position];
          const step = .5;
          const key = e.key;
          if (axis === "x") {
            p[0] += key === "ArrowLeft" || key === "ArrowDown" || key === "s" ||
                key === "S"
              ? -step
              : step;
          } else if (axis === "y") {
            p[1] += key === "ArrowLeft" || key === "ArrowDown" || key === "s" ||
                key === "S"
              ? -step
              : step;
          } else if (axis === "z") {
            p[2] += key === "ArrowLeft" || key === "ArrowDown" || key === "s" ||
                key === "S"
              ? -step
              : step;
          } else if (key === "ArrowLeft") p[0] -= step;
          else if (key === "ArrowRight") p[0] += step;
          else if (key === "ArrowUp") p[2] -= step;
          else if (key === "ArrowDown") p[2] += step;
          else if (key === "w" || key === "W") p[1] += step;
          else if (key === "s" || key === "S") p[1] -= step;
          move(selected, p);
        }
      }
      if (
        e.key.toLowerCase() === "x" || e.key.toLowerCase() === "y" ||
        e.key.toLowerCase() === "z"
      ) document.body.dataset.moveAxis = e.key.toLowerCase();
    };
    window.addEventListener("keydown", keyDown);
    return () => window.removeEventListener("keydown", keyDown);
  }, [
    placing,
    selected,
    components,
    realComponents,
    exploded,
    move,
    remove,
    rotate,
    setRotation3,
    setPlacementRotation3,
  ]);
  useEffect(() => {
    const frame = () => {
      const bounds = new THREE.Box3();
      components.forEach((c) =>
        bounds.expandByPoint(new THREE.Vector3(...c.position))
      );
      const sphere = bounds.getBoundingSphere(new THREE.Sphere());
      // Fit the bounding sphere (plus part size) in the vertical FOV:
      // d = r / sin(fov / 2), keeping the current viewing direction.
      const radius = sphere.radius + 1.2;
      const fov = THREE.MathUtils.degToRad(
        (camera as THREE.PerspectiveCamera).fov ?? 42,
      );
      const distance = radius / Math.sin(fov / 2) * .8;
      const target = controls?.target ?? new THREE.Vector3();
      const direction = camera.position.clone().sub(target).normalize();
      if (direction.lengthSq() < .5) direction.set(.55, .5, .65).normalize();
      target.copy(sphere.center);
      camera.position.copy(sphere.center).addScaledVector(direction, distance);
      camera.lookAt(sphere.center);
    };
    window.addEventListener("pipelab:frame-scene", frame);
    return () => window.removeEventListener("pipelab:frame-scene", frame);
  }, [camera, components, controls]);
  // Open on the model, not on an empty floor: frame once the saved project has
  // loaded (the local starter parts it replaces sit elsewhere). Offline, frame
  // the local parts after a moment instead.
  const framedOnce = useRef(false);
  const loadedProject = useStore((s) => s.projectId);
  useEffect(() => {
    if (framedOnce.current || !components.length || !controls) return;
    const timer = setTimeout(() => {
      framedOnce.current = true;
      window.dispatchEvent(new CustomEvent("pipelab:frame-scene"));
    }, loadedProject ? 250 : 2000);
    return () => clearTimeout(timer);
  }, [components, controls, loadedProject]);
  return (
    <ViewContext.Provider value={viewRange}>
      <StudioLighting low={lowQuality} />
      <HoverTag components={components} />
      <Grid
        args={[40, 40]}
        position={[0, -.04, 0]}
        cellSize={1}
        cellThickness={.55}
        cellColor="#c3c9ce"
        sectionSize={5}
        sectionThickness={1.2}
        sectionColor="#9097a0"
        fadeDistance={26}
        infiniteGrid
      />
      <PeerTags />
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, 0, 0]}
        onPointerDown={(e) => {
          e.stopPropagation();
          if (!placing && !selected) setSelected(null);
        }}
      >
        <planeGeometry args={[100, 100]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
      {connections.map((c) => {
        const a = components.find((x) => x.id === c.fromComponent),
          b = components.find((x) => x.id === c.toComponent);
        if (!a || !b) return null;
        const ap = a.ports.find((p) => p.id === c.fromPort)?.position ??
            [0, 0, 0],
          bp = b.ports.find((p) => p.id === c.toPort)?.position ?? [0, 0, 0];
        const av = new THREE.Vector3(...a.position).add(
            new THREE.Vector3(...ap).applyEuler(
              new THREE.Euler(...(a.rotation3 ?? [0, a.rotation, 0])),
            ),
          ),
          bv = new THREE.Vector3(...b.position).add(
            new THREE.Vector3(...bp).applyEuler(
              new THREE.Euler(...(b.rotation3 ?? [0, b.rotation, 0])),
            ),
          );
        const delta = bv.clone().sub(av);
        const len = delta.length();
        const mid = av.clone().add(bv).multiplyScalar(.5);
        const q = new THREE.Quaternion().setFromUnitVectors(
          new THREE.Vector3(0, 1, 0),
          delta.clone().normalize(),
        );
        const aligned = !exploded && len <= .2;
        const flowing = running && aligned && pressure > 0 &&
          (a.flow > 0 || b.flow > 0);
        const color = exploded
          ? "#8fa3a0"
          : aligned
          ? (flowing ? "#4eb8df" : "#a6b5b1")
          : "#e3a66d";
        return (
          <group
            key={c.id}
            position={mid}
            quaternion={q}
            onDoubleClick={(e) => {
              e.stopPropagation();
              disconnect(a.id, b.id);
            }}
          >
            {aligned
              ? (
                <>
                  <mesh castShadow>
                    <cylinderGeometry
                      args={[.15, .15, Math.max(.01, len), 20, 1, true]}
                    />
                    <meshStandardMaterial
                      color={color}
                      metalness={.55}
                      roughness={.28}
                      side={THREE.DoubleSide}
                    />
                  </mesh>
                  <mesh>
                    <cylinderGeometry
                      args={[.112, .112, Math.max(.01, len - .02), 16, 1, true]}
                    />
                    <meshStandardMaterial
                      color="#121a1c"
                      side={THREE.DoubleSide}
                    />
                  </mesh>
                  {flowing && (
                    <mesh>
                      <cylinderGeometry
                        args={[.09, .09, Math.max(.05, len - .08), 12, 1]}
                      />
                      <meshBasicMaterial
                        color="#35bdf5"
                        transparent
                        opacity={.88}
                        toneMapped={false}
                      />
                    </mesh>
                  )}
                  {flowing && <WaterFlow length={Math.max(.1, len)} />}
                </>
              )
              : (
                <>
                  <mesh>
                    <cylinderGeometry args={[.018, .018, len, 8, 1, true]} />
                    <meshBasicMaterial
                      color={color}
                      transparent
                      opacity={.15}
                    />
                  </mesh>
                  {Array.from(
                    { length: Math.max(2, Math.ceil(len / .16)) },
                    (_, i) => (
                      <mesh
                        key={i}
                        position={[
                          0,
                          -len / 2 +
                          (i + .5) * len / Math.max(2, Math.ceil(len / .16)),
                          0,
                        ]}
                      >
                        <sphereGeometry args={[.025, 7, 7]} />
                        <meshBasicMaterial color={color} />
                      </mesh>
                    ),
                  )}
                </>
              )}
            {running && pressure > 0 && !aligned && (
              <Leak position={[0, 0, 0]} />
            )}
          </group>
        );
      })}
      {running && !exploded &&
        leaks.map((leak) => {
          const owner = components.find((x) => x.id === leak.component_id);
          const port = owner?.ports.find((p) => p.id === leak.port_id);
          // Water leaves along the open port's outward axis; a tap pours
          // down; a burst body sprays up.
          const direction = leak.kind === "outlet"
            ? new THREE.Vector3(0, -1, 0)
            : leak.kind === "break" || !owner || !port
            ? new THREE.Vector3(0, 1, 0)
            : new THREE.Vector3(...port.position).normalize().applyEuler(
              new THREE.Euler(...(owner.rotation3 ?? [0, owner.rotation, 0])),
            ).add(new THREE.Vector3(0, .15, 0));
          const jet = leak.jet_speed ?? Math.sqrt(2 * 9.81 * leak.pressure * .70307);
          return (
            <group key={`${leak.component_id}-${leak.port_id}`}>
              {fluid.phase === "gas"
                ? (
                  <GasPlume
                    position={leak.position}
                    direction={leak.kind === "outlet" ? new THREE.Vector3(0, .3, 1) : direction}
                    massFlow={leak.mass_flow ?? 0}
                    low={lowQuality}
                    flammable={fluid.flammable && leak.kind !== "outlet"}
                  />
                )
                : (
                  <Spray
                    position={leak.position}
                    direction={direction}
                    jetSpeed={jet}
                    flow={leak.flow ?? 0}
                    low={lowQuality}
                    gentle={leak.kind === "outlet"}
                  />
                )}
              <Html zIndexRange={[4, 0]} center
                position={[leak.position[0], leak.position[1] + .35, leak.position[2]]}>
                <span className={`water-tag ${leak.kind === "break" ? "break" : ""} ${
                  fluid.flammable && leak.kind === "leak" ? "hazard" : ""}`}>
                  {leakLabel(leak, fluid)}
                </span>
              </Html>
            </group>
          );
        })}

      {components.map((c) => (
        <group
          key={c.id}
          onPointerMove={(e) => {
            if (dragging && selected === c.id) {
              const axis = document.body.dataset.moveAxis;
              const p: [number, number, number] = [
                e.point.x,
                e.point.y,
                e.point.z,
              ];
              if (axis === "x") {
                p[1] = c.position[1];
                p[2] = c.position[2];
              } else if (axis === "y") {
                p[0] = c.position[0];
                p[2] = c.position[2];
              } else if (axis === "z") {
                p[0] = c.position[0];
                p[1] = c.position[1];
              } else p[1] = c.position[1];
              move(c.id, p);
              setHandPosition(new THREE.Vector3(...p));
            }
          }}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.stopPropagation();
            if (connectionMode) {
              if (selected) disconnect(selected, c.id);
              else setSelected(c.id);
              return;
            }
            if (!placing) {
              setSelected(c.id);
              if (c.type !== "tap" && !exploded) {
                setDragging(true);
                setHandPosition(new THREE.Vector3(...c.position));
              }
            }
          }}
          onPointerUp={() => setDragging(false)}
        >
          <ComponentMesh component={c} />
          {k > .35 && (
            <Html zIndexRange={[4, 0]}
              center
              position={[c.position[0], c.position[1] + .95, c.position[2]]}
              distanceFactor={8}
              style={{ pointerEvents: "none", opacity: Math.min(1, (k - .35) * 3) }}
            >
              <span className="explode-label">
                {c.name}
                <small>{c.material}</small>
              </span>
            </Html>
          )}
          {c.type === "tap" && selected === c.id && (
            <Html zIndexRange={[4, 0]} center position={[0, .9, 0]} distanceFactor={10}>
              <span className={`tap-state-tag ${c.open ? "open" : "closed"}`}>
                {c.open ? "Outlet open" : "Outlet closed"}
              </span>
            </Html>
          )}
        </group>
      ))}
      {dragging && <HandCursor position={handPosition} />}
      {base && (() => {
        const snap = snapPlacement(
          placing!,
          probe,
          rotation3,
          components,
          connections,
        );
        return (
          <>
            <group position={snap.position}>
              <ComponentMesh
                component={{
                  ...base,
                  position: [0, 0, 0],
                  rotation3: snap.rotation3,
                  rotation: snap.rotation3[1],
                }}
                ghost
              />
            </group>
            {snap.target && (
              <mesh position={snap.target}>
                <sphereGeometry args={[.13, 16, 16]} />
                <meshBasicMaterial
                  color={snap.splice ? "#f0b45a" : "#b3ef77"}
                  transparent
                  opacity={.75}
                  depthTest={false}
                />
              </mesh>
            )}
            {!snap.target && (
              <mesh
                position={[snap.position[0], .01, snap.position[2]]}
                rotation={[-Math.PI / 2, 0, 0]}
              >
                <ringGeometry args={[.18, .24, 24]} />
                <meshBasicMaterial color="#a7ed70" transparent opacity={.6} />
              </mesh>
            )}
          </>
        );
      })()}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -.052, 0]}>
        <planeGeometry args={[100, 100]} />
        <meshBasicMaterial transparent opacity={0} />
      </mesh>
      <OrbitControls
        enabled={!dragging}
        enableDamping={!lowQuality}
        enableZoom={!placing}
        makeDefault
        target={[0, 0, 0]}
        minDistance={3}
        maxDistance={60}
        maxPolarAngle={Math.PI / 1.95}
        dampingFactor={.09}
        zoomSpeed={.8}
        rotateSpeed={.65}
        panSpeed={.8}
        screenSpacePanning
      />
    </ViewContext.Provider>
  );
}

/** Solved values of the part under the pointer, shown in every view but the plain material one. */
function HoverTag({ components }: { components: ComponentEntity[] }) {
  const hovered = useStore((s) => s.hovered);
  const view = useStore((s) => s.view);
  const running = useStore((s) => s.running);
  const c = components.find((x) => x.id === hovered);
  if (!c || !running || view === "material") return null;
  const rows: [string, string][] = [
    ["Pressure", `${c.pressure.toFixed(1)} psi`],
    ["Flow", `${c.flow.toFixed(2)} L/min`],
  ];
  if (c.type !== "tank") {
    rows.push(["Velocity", `${(c.velocity ?? 0).toFixed(2)} m/s`]);
    rows.push(["Head loss", `${(c.headloss ?? 0).toFixed(3)} psi`]);
  }
  return (
    <Html zIndexRange={[6, 0]} position={[c.position[0], c.position[1] + .8, c.position[2]]} center
      style={{ pointerEvents: "none" }}>
      <div className="hover-tag">
        <b>{c.name}</b>
        {rows.map(([k, v]) => (
          <span key={k} className={VIEW_LABELS[view] === k ? "on" : ""}>{k}<em>{v}</em></span>
        ))}
        {(c.statusReasons ?? []).map((r) => (
          <span key={r.kind} className={`reason ${r.level}`}>{r.text}</span>
        ))}
      </div>
    </Html>
  );
}

/** Name tags over the parts other visitors are holding. */
function PeerTags() {
  const peers = usePresence((s) => s.peers);
  const components = useStore((s) => s.components);
  return (
    <>
      {Object.values(peers).map((peer) => {
        const part = components.find((c) => c.id === peer.selected);
        if (!part) return null;
        return (
          <Html
            key={peer.id}
            zIndexRange={[5, 0]}
            center
            position={[part.position[0], part.position[1] + 1.45, part.position[2]]}
            distanceFactor={11}
            style={{ pointerEvents: "none" }}
          >
            <span
              className="peer-tag"
              style={{ background: peer.color, color: inkOn(peer.color) }}
            >
              <i>{initials(peer.name)}</i>
              {peer.name}
            </span>
          </Html>
        );
      })}
    </>
  );
}

function StaticNetwork() {
  const components = useStore((s) => s.components);
  const connections = useStore((s) => s.connections);
  const selected = useStore((s) => s.selected);
  const setSelected = useStore((s) => s.setSelected);
  const placing = useStore((s) => s.placing);
  const place = useStore((s) => s.place);
  const [rotation, setRotation] = useState(0);
  const scale = 74;
  const xs = components.map((c) => c.position[0]);
  const zs = components.map((c) => c.position[2]);
  const minX = Math.min(-5, ...xs) - 1, maxX = Math.max(5, ...xs) + 1;
  const minZ = Math.min(-3, ...zs) - 1, maxZ = Math.max(3, ...zs) + 1;
  const width = (maxX - minX) * scale, height = (maxZ - minZ) * scale;
  const point = (x: number, z: number) => ({
    x: (x - minX) * scale,
    y: (z - minZ) * scale,
  });
  const glyph: Record<ComponentEntity["type"], string> = {
    tank: "TANK",
    pipe: "PIPE",
    "curved-pipe": "ELBOW",
    valve: "VALVE",
    tap: "TAP",
    tee: "TEE",
    "check-valve": "CHECK",
    "flow-meter": "METER",
    "pressure-gauge": "GAUGE",
    cap: "CAP",
    custom: "CUSTOM",
  };
  const colors: Record<ComponentEntity["type"], string> = {
    tank: "#8fa5a5",
    pipe: "#97a9a9",
    "curved-pipe": "#97a9a9",
    valve: "#dcae61",
    tap: "#65c9d4",
    tee: "#97a9a9",
    "check-valve": "#dcae61",
    "flow-meter": "#dcae61",
    "pressure-gauge": "#dcae61",
    cap: "#97a9a9",
    custom: "#a991cf",
  };
  const centerX = point(0, 0).x, centerY = point(0, 0).y;
  const doPlace = (event: ReactMouseEvent<SVGSVGElement>) => {
    if (!placing) {
      setSelected(null);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const x = Math.round(
      (event.clientX - rect.left) / rect.width * width / scale + minX,
    );
    const z = Math.round(
      (event.clientY - rect.top) / rect.height * height / scale + minZ,
    );
    place(placing, [x, .2, z], rotation);
  };
  return (
    <div
      className="fallback-scene"
      aria-label="2D plumbing network editor"
      onClick={(event) => {
        if (event.target === event.currentTarget) setSelected(null);
      }}
    >
      <div className="fallback-scene-note">
        <span className="fallback-badge">2D EDITOR</span>{" "}
        WebGL is unavailable. Network editing remains active.
      </div>
      <div className="fallback-controls">
        <button onClick={() => setRotation((r) => r + Math.PI / 2)}>
          ↻ Rotate
        </button>
        <span>Click a component to inspect · click empty space to place</span>
      </div>
      <div className="fallback-scroll">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          onClick={doPlace}
          role="img"
          aria-label="Plumbing network components and connections"
        >
          <defs>
            <pattern
              id="fallback-grid"
              width={scale / 2}
              height={scale / 2}
              patternUnits="userSpaceOnUse"
            >
              <path
                d={`M ${scale / 2} 0 L 0 0 0 ${scale / 2}`}
                fill="none"
                stroke="#293535"
                strokeWidth="1"
              />
            </pattern>
          </defs>
          <rect width={width} height={height} fill="url(#fallback-grid)" />
          <line
            x1={centerX}
            y1="0"
            x2={centerX}
            y2={height}
            stroke="#be776733"
            strokeWidth="1"
          />
          <line
            x1="0"
            y1={centerY}
            x2={width}
            y2={centerY}
            stroke="#68a48f33"
            strokeWidth="1"
          />
          {connections.map((c) => {
            const a = components.find((v) => v.id === c.fromComponent),
              b = components.find((v) => v.id === c.toComponent);
            if (!a || !b) return null;
            const p1 = point(a.position[0], a.position[2]),
              p2 = point(b.position[0], b.position[2]);
            return (
              <g key={c.id}>
                <line
                  x1={p1.x}
                  y1={p1.y}
                  x2={p2.x}
                  y2={p2.y}
                  stroke="#111819"
                  strokeWidth="19"
                  strokeLinecap="round"
                />
                <line
                  x1={p1.x}
                  y1={p1.y}
                  x2={p2.x}
                  y2={p2.y}
                  stroke="#9eaeab"
                  strokeWidth="10"
                  strokeLinecap="round"
                />
                <line
                  x1={p1.x}
                  y1={p1.y}
                  x2={p2.x}
                  y2={p2.y}
                  stroke="#d2ded7"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </g>
            );
          })}
          {components.map((c) => {
            const p = point(c.position[0], c.position[2]);
            const color = c.status === "failed"
              ? "#ff5262"
              : c.status === "warning"
              ? "#ffbd4a"
              : colors[c.type];
            const isSelected = selected === c.id;
            return (
              <g
                key={c.id}
                transform={`translate(${p.x} ${p.y}) rotate(${
                  c.rotation * 180 / Math.PI
                })`}
                onClick={(e) => {
                  e.stopPropagation();
                  setSelected(c.id);
                }}
                style={{ cursor: "pointer" }}
              >
                <circle
                  r={isSelected ? 27 : 23}
                  fill={isSelected ? "#a7ed7022" : "#121819"}
                  stroke={isSelected ? "#a7ed70" : color}
                  strokeWidth={isSelected ? 3 : 2}
                />
                <circle r="15" fill={color} opacity=".2" stroke={color} />
                <text
                  y="4"
                  textAnchor="middle"
                  fill={color}
                  fontSize="9"
                  fontFamily="DM Mono"
                  fontWeight="bold"
                >
                  {glyph[c.type]}
                </text>
                {c.status === "failed" && (
                  <circle cx="18" cy="-18" r="6" fill="#ff5262" />
                )}
                <text
                  y="38"
                  textAnchor="middle"
                  fill="#b6c3ba"
                  fontSize="10"
                  fontFamily="DM Sans"
                >
                  {c.name}
                </text>
                <text
                  y="51"
                  textAnchor="middle"
                  fill="#73827b"
                  fontSize="8"
                  fontFamily="DM Mono"
                >
                  {c.pressure.toFixed(0)} PSI
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

class CanvasErrorBoundary extends Component<
  { children: ReactNode; onError: () => void },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(_error: Error, _info: ErrorInfo) {
    this.props.onError();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

export default function NetworkScene() {
  const [webglAvailable, setWebglAvailable] = useState<boolean | null>(null);
  useEffect(() => {
    try {
      const canvas = document.createElement("canvas");
      const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
      if (gl) {
        const extension = gl.getExtension("WEBGL_lose_context");
        extension?.loseContext();
      }
      setWebglAvailable(Boolean(gl));
    } catch {
      setWebglAvailable(false);
    }
  }, []);
  if (webglAvailable === null) {
    return <div className="scene-loading">Preparing network view…</div>;
  }
  if (!webglAvailable) return <StaticNetwork />;
  return <AdaptiveCanvas onError={() => setWebglAvailable(false)} />;
}

/**
 * Render-quality strategy for low-end devices:
 * 1. Detect weak hardware before creating the GL context (cores, memory,
 *    GPU string, mobile UA) and start on the "low" profile.
 * 2. "low": no MSAA, no shadow maps, no fill light, half the geometry
 *    segments, DPR capped at 1.
 * 3. At runtime PerformanceMonitor watches the frame rate and steps the DPR
 *    down/up; if it keeps failing it falls back to "low" for good.
 */
function AdaptiveCanvas({ onError }: { onError: () => void }) {
  const fluidName = useStore((s) => s.components.find((c) => c.type === "tank")?.fluid);
  const fluid = useMemo(() => networkFluid([{ type: "tank", fluid: fluidName }]), [fluidName]);
  const quality = useStore((s) => s.quality);
  const setResolvedQuality = useStore((s) => s.setResolvedQuality);
  const detected = useMemo(() => detectLowEndDevice(), []);
  const [fellBack, setFellBack] = useState(false);
  const low = quality === "low" || (quality === "auto" && (detected.low || fellBack));
  const maxDpr = low ? 1 : Math.min(window.devicePixelRatio || 1, 1.75);
  const [dpr, setDpr] = useState(maxDpr);
  useEffect(() => {
    setResolvedQuality(low ? "low" : "high");
    setDpr(maxDpr);
  }, [low, maxDpr, setResolvedQuality]);
  return (
    <CanvasErrorBoundary onError={onError}>
      <Canvas
        // Antialias is fixed at context creation, so switching profile remounts.
        key={low ? "low" : "high"}
        shadows={!low}
        dpr={dpr}
        gl={{
          antialias: !low,
          powerPreference: low ? "low-power" : "high-performance",
          stencil: false,
          // AgX keeps bright metal highlights from clipping; the high
          // profile applies it in the effect chain instead.
        }}
        // R3F would otherwise force ACES. AgX keeps bright metal highlights from
        // clipping; the high profile applies it in the effect chain instead.
        onCreated={({ gl }) => {
          gl.toneMapping = low ? THREE.AgXToneMapping : THREE.NoToneMapping;
        }}
        fallback={<StaticNetwork />}
      >
        <PerformanceMonitor
          bounds={() => [45, 58]}
          flipflops={3}
          onDecline={() => setDpr((d) => Math.max(.6, +(d - .25).toFixed(2)))}
          onIncline={() => setDpr((d) => Math.min(maxDpr, +(d + .25).toFixed(2)))}
          onFallback={() => {
            if (quality === "auto") setFellBack(true);
          }}
        />
        <PerfProbe dpr={dpr} />
        <PerspectiveCamera makeDefault position={[9, 8, 11]} fov={42} />
        <FluidContext.Provider value={fluid}>
          <SceneContents />
        </FluidContext.Provider>
        <PostEffects low={low} />
      </Canvas>
    </CanvasErrorBoundary>
  );
}
