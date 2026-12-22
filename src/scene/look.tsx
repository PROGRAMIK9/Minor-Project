/**
 * How the twin looks: studio lighting, post effects, the results colour
 * scale, water moving inside the pipes, and leaks that spray.
 *
 * Everything costly is gated on the high render profile; the low profile
 * keeps the plain lights it always had.
 */
import { useFrame } from "@react-three/fiber";
import {
  ContactShadows,
  Environment,
  Lightformer,
} from "@react-three/drei";
import { EffectComposer, N8AO, ToneMapping } from "@react-three/postprocessing";
import { ToneMappingMode } from "postprocessing";
import { createContext, useContext, useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { type Fluid, fluidFor } from "../domain/catalog";
import type { ComponentEntity } from "../domain/types";

/** What the network carries, provided by the scene: colours the flow, sprays and pools. */
export const FluidContext = createContext<Fluid>(fluidFor("Fresh water"));

/** Deep and light tones of a fluid for the flow shader, and how see-through it is. */
function fluidTones(fluid: Fluid) {
  const base = new THREE.Color(fluid.colour);
  const deep = base.clone().multiplyScalar(fluid.group === "Water" ? .45 : .6);
  const light = base.clone().lerp(new THREE.Color("#ffffff"), fluid.colour === "#2b1d12" ? .18 : .55);
  // Gas is invisible in life: show only a faint, fast ribbon.
  const alpha = fluid.phase === "gas" ? .22 : fluid.group === "Water" ? 1 : Math.min(1, fluid.opacity + .15);
  return { deep, light, alpha };
}

export type ViewMode =
  | "material"
  | "water"
  | "pressure"
  | "velocity"
  | "flow"
  | "headloss";

export const VIEW_LABELS: Record<ViewMode, string> = {
  material: "Material",
  water: "Fluid",
  pressure: "Pressure",
  velocity: "Velocity",
  flow: "Flow",
  headloss: "Head loss",
};

export const VIEW_UNITS: Partial<Record<ViewMode, string>> = {
  pressure: "psi",
  velocity: "m/s",
  flow: "L/min",
  headloss: "psi",
};

/** The value a results view colours by; undefined in the material and water views. */
export const metricOf = (c: ComponentEntity, view: ViewMode) =>
  view === "pressure"
    ? c.pressure
    : view === "velocity"
    ? c.velocity ?? 0
    : view === "flow"
    ? c.flow
    : view === "headloss"
    ? c.headloss ?? 0
    : undefined;

// Cividis (Nuñez, Anderton & Renslow 2018): perceptually uniform and readable
// with colour-vision deficiency. Nine stops, interpolated in linear RGB.
const CIVIDIS = [
  "#00204d", "#00336f", "#39486b", "#575d6d", "#707173",
  "#8a8779", "#a69d75", "#c4b56c", "#e4cf5b", "#ffea46",
].map((hex) => new THREE.Color(hex));

export function cividis(t: number) {
  const x = Math.max(0, Math.min(1, t)) * (CIVIDIS.length - 1);
  const i = Math.min(CIVIDIS.length - 2, Math.floor(x));
  return CIVIDIS[i].clone().lerp(CIVIDIS[i + 1], x - i);
}

export const cividisCss = (t: number) => `#${cividis(t).getHexString()}`;

/** Class breaks for a legend: five equal classes over the range in view. */
export function legendBreaks(min: number, max: number, classes = 5) {
  const span = max - min || 1;
  return Array.from({ length: classes }, (_, i) => ({
    from: min + span * i / classes,
    to: min + span * (i + 1) / classes,
    color: cividisCss((i + .5) / classes),
  }));
}

export function rangeOf(components: ComponentEntity[], view: ViewMode) {
  const values = components
    .filter((c) => c.type !== "tank")
    .map((c) => metricOf(c, view))
    .filter((v): v is number => v !== undefined && Number.isFinite(v));
  if (!values.length) return { min: 0, max: 1 };
  const min = Math.min(...values), max = Math.max(...values);
  return { min, max: max > min ? max : min + 1 };
}

export function StudioLighting({ low }: { low: boolean }) {
  if (low) {
    return (
      <>
        <ambientLight intensity={1.4} />
        <directionalLight position={[4, 8, 5]} intensity={2.4} />
      </>
    );
  }
  return (
    <>
      {/* A soft-box studio built from light panels: reflections for metal
          without downloading an HDRI, so it works offline. */}
      <Environment resolution={256} frames={1}>
        <Lightformer form="rect" intensity={2.2} position={[0, 6, 0]} rotation-x={Math.PI / 2} scale={[12, 4, 1]} />
        <Lightformer form="rect" intensity={1.4} position={[-7, 2, 3]} rotation-y={Math.PI / 2} scale={[8, 2.5, 1]} />
        <Lightformer form="rect" intensity={.9} position={[7, 3, -2]} rotation-y={-Math.PI / 2} scale={[6, 3, 1]} />
        <Lightformer form="ring" color="#dfe9ff" intensity={1.6} position={[2, 4, 8]} scale={3} />
      </Environment>
      <ambientLight intensity={.35} />
      <directionalLight
        position={[4, 8, 5]}
        intensity={1.6}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-.0004}
      />
      <ContactShadows
        position={[0, .005, 0]}
        opacity={.42}
        scale={34}
        blur={2.2}
        far={7}
        resolution={1024}
        color="#1d2a2c"
      />
    </>
  );
}

export function PostEffects({ low }: { low: boolean }) {
  if (low) return null;
  return (
    <EffectComposer multisampling={4} enableNormalPass={false}>
      <N8AO aoRadius={.55} intensity={2.2} distanceFalloff={.6} halfRes />
      <ToneMapping mode={ToneMappingMode.AGX} />
    </EffectComposer>
  );
}

const waterVertex = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormal;
  void main() {
    vUv = uv;
    vNormal = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// Two layers of streaks scroll along the pipe at different speeds; the
// offset grows with the solved velocity and its sign follows the flow.
const waterFragment = /* glsl */ `
  uniform float uTime;
  uniform float uSpeed;
  uniform float uLength;
  uniform float uAlongX;
  uniform vec3 uDeep;
  uniform vec3 uLight;
  uniform float uAlpha;
  varying vec2 vUv;
  varying vec3 vNormal;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
  }
  void main() {
    float along = mix(vUv.y, vUv.x, uAlongX) * uLength;
    float around = mix(vUv.x, vUv.y, uAlongX);
    float a = noise(vec2(around * 9.0, along * 3.0 - uTime * uSpeed * 3.0));
    float b = noise(vec2(around * 5.0 + 3.1, along * 1.6 - uTime * uSpeed * 1.5));
    float streak = smoothstep(.55, .95, a * .65 + b * .55);
    float rim = pow(1.0 - abs(vNormal.z), 2.0);
    vec3 color = mix(uDeep, uLight, streak * .85 + rim * .25);
    gl_FragColor = vec4(color, (.78 + streak * .2) * uAlpha);
  }
`;

function useWaterMaterial(length: number, speed: number, alongX: boolean) {
  const fluid = useContext(FluidContext);
  const tones = useMemo(() => fluidTones(fluid), [fluid]);
  const material = useMemo(() =>
    new THREE.ShaderMaterial({
      vertexShader: waterVertex,
      fragmentShader: waterFragment,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uSpeed: { value: 0 },
        uLength: { value: 1 },
        uAlongX: { value: alongX ? 1 : 0 },
        uDeep: { value: tones.deep },
        uLight: { value: tones.light },
        uAlpha: { value: tones.alpha },
      },
    }), [alongX, tones]);
  useEffect(() => () => material.dispose(), [material]);
  useFrame(({ clock }) => {
    material.uniforms.uTime.value = clock.elapsedTime;
    // Compress the range so 0.05 m/s still moves and 3 m/s does not blur.
    // Gas moves several times faster than liquid at the same flow; keep it readable.
    const shown = fluid.phase === "gas" ? Math.sqrt(Math.abs(speed)) * .8 : Math.sqrt(Math.abs(speed)) * 1.4;
    material.uniforms.uSpeed.value = Math.sign(speed) * (.25 + shown);
    material.uniforms.uLength.value = length;
  });
  return material;
}

/**
 * Water along the axis of a straight part, as a core inside its bore.
 * length runs along local Y; speed is m/s, positive from the part's first
 * port to its second; radius is the bore radius in scene units.
 */
export function WaterCore(
  { length, speed, radius, low }: { length: number; speed: number; radius: number; low: boolean },
) {
  const material = useWaterMaterial(length, speed, false);
  return (
    <mesh material={material} renderOrder={2}>
      <cylinderGeometry args={[radius, radius, length, low ? 10 : 18, 1, true]} />
    </mesh>
  );
}

/** Water around a quarter bend (the elbow's arc), in the elbow's own frame. */
export function WaterArc(
  { radius, tube, speed, low }: { radius: number; tube: number; speed: number; low: boolean },
) {
  // The arc's u runs from the outlet to the inlet, so the flow scrolls the other way.
  const material = useWaterMaterial(radius * Math.PI / 2, -speed, true);
  return (
    <mesh material={material} renderOrder={2}>
      <torusGeometry args={[radius, tube, low ? 8 : 12, low ? 16 : 32, Math.PI / 2]} />
    </mesh>
  );
}

const G = 9.81;

/**
 * Water leaving the network. Droplets fly as projectiles from the port,
 * launched along `direction`; the shown speed grows with the square root of
 * Torricelli's jet speed so a stronger leak visibly throws farther without
 * leaving the scene. A puddle grows where they land.
 */
export function Spray(
  { position, direction, jetSpeed, flow, low, gentle = false }: {
    position: [number, number, number];
    direction: THREE.Vector3;
    jetSpeed: number;
    flow: number;
    low: boolean;
    gentle?: boolean;
  },
) {
  const fluid = useContext(FluidContext);
  const drop = fluid.group === "Water" ? "#8fdcff" : fluid.colour;
  const pool = fluid.group === "Water" ? "#4aa6cf" : fluid.colour;
  const count = low ? 40 : 140;
  const mesh = useRef<THREE.InstancedMesh>(null);
  const puddle = useRef<THREE.Mesh>(null);
  const shown = gentle ? 1.2 : 1.6 * Math.sqrt(Math.max(.1, jetSpeed));
  const dir = useMemo(() => direction.clone().normalize(), [direction]);
  // Where a droplet launched straight along dir lands (y = 0), for the puddle.
  const landing = useMemo(() => {
    const vy = dir.y * shown, h = Math.max(.01, position[1]);
    const t = (vy + Math.sqrt(vy * vy + 2 * G * h)) / G;
    return [position[0] + dir.x * shown * t, .012, position[2] + dir.z * shown * t] as [number, number, number];
  }, [dir, shown, position]);
  const drops = useMemo(() =>
    Array.from({ length: count }, (_, i) => ({
      born: -i / count * 1.6,
      spread: new THREE.Vector3((Math.random() - .5), (Math.random() - .5), (Math.random() - .5)).multiplyScalar(gentle ? .12 : .32),
      scale: .5 + Math.random() * .7,
    })), [count, gentle]);
  const tmp = useMemo(() => new THREE.Object3D(), []);
  const start = useRef<number | null>(null);
  useFrame(({ clock }) => {
    const now = clock.elapsedTime;
    if (start.current === null) start.current = now;
    const m = mesh.current;
    if (!m) return;
    drops.forEach((d, i) => {
      let age = now - start.current! + d.born;
      const v = dir.clone().add(d.spread).normalize().multiplyScalar(shown * (.85 + d.scale * .2));
      // Recycle a droplet once it has reached the floor.
      const tLand = (v.y + Math.sqrt(v.y * v.y + 2 * G * Math.max(.01, position[1]))) / G;
      if (age < 0) {
        tmp.scale.setScalar(0);
      } else {
        age = age % Math.max(.05, tLand);
        tmp.position.set(
          position[0] + v.x * age,
          position[1] + v.y * age - .5 * G * age * age,
          position[2] + v.z * age,
        );
        tmp.scale.setScalar((gentle ? .028 : .035) * d.scale);
      }
      tmp.updateMatrix();
      m.setMatrixAt(i, tmp.matrix);
    });
    m.instanceMatrix.needsUpdate = true;
    if (puddle.current) {
      const grown = Math.min(1, (now - start.current!) / 6);
      const r = Math.min(1.4, .22 + Math.sqrt(Math.max(0, flow)) * .06) * (.2 + .8 * grown);
      puddle.current.scale.set(r, r, 1);
    }
  });
  return (
    <>
      <instancedMesh ref={mesh} args={[undefined, undefined, count]} frustumCulled={false}>
        <sphereGeometry args={[1, 6, 6]} />
        <meshStandardMaterial color={drop} roughness={.05} metalness={0} transparent opacity={.85} />
      </instancedMesh>
      {!gentle && (
        <mesh ref={puddle} position={landing} rotation={[-Math.PI / 2, 0, 0]} renderOrder={1}>
          <circleGeometry args={[1, low ? 20 : 40]} />
          <meshStandardMaterial color={pool} roughness={fluid.group === "Petroleum" ? .02 : .04} metalness={.1}
            transparent opacity={fluid.group === "Petroleum" ? .78 : .5} depthWrite={false} />
        </mesh>
      )}
    </>
  );
}

/**
 * Gas escaping an open port. Gas is invisible, so the plume is drawn as heat
 * haze: soft puffs that leave along the port's axis, slow down, expand and
 * fade. A flammable gas also gets a ring on the floor whose radius grows with
 * the square root of the mass flow, where an ignition source must not be.
 */
export function GasPlume(
  { position, direction, massFlow, low, flammable }: {
    position: [number, number, number];
    direction: THREE.Vector3;
    massFlow: number; // kg/h
    low: boolean;
    flammable: boolean;
  },
) {
  const fluid = useContext(FluidContext);
  const count = low ? 18 : 48;
  const mesh = useRef<THREE.InstancedMesh>(null);
  const ring = useRef<THREE.Mesh>(null);
  const dir = useMemo(() => direction.clone().normalize(), [direction]);
  const reach = Math.min(2.2, .5 + Math.sqrt(Math.max(0, massFlow)) * .35);
  const puffs = useMemo(() =>
    Array.from({ length: count }, (_, i) => ({
      phase: i / count,
      drift: new THREE.Vector3(Math.random() - .5, Math.random() * .6, Math.random() - .5).multiplyScalar(.5),
      size: .6 + Math.random() * .8,
    })), [count]);
  const tmp = useMemo(() => new THREE.Object3D(), []);
  const material = useMemo(() => new THREE.MeshBasicMaterial({
    color: new THREE.Color(fluid.colour), transparent: true, opacity: .16, depthWrite: false,
  }), [fluid.colour]);
  useEffect(() => () => material.dispose(), [material]);
  useFrame(({ clock, camera }) => {
    const m = mesh.current;
    if (!m) return;
    const t = clock.elapsedTime;
    puffs.forEach((p, i) => {
      const age = (t * .55 + p.phase) % 1; // 0 at the port, 1 fully dispersed
      // Fast at the port, slowing as it mixes with air: distance grows like sqrt(age).
      const along = dir.clone().multiplyScalar(Math.sqrt(age) * reach).add(p.drift.clone().multiplyScalar(age));
      tmp.position.set(position[0] + along.x, position[1] + along.y + age * .25, position[2] + along.z);
      tmp.quaternion.copy(camera.quaternion);
      tmp.scale.setScalar((.05 + age * .32) * p.size);
      tmp.updateMatrix();
      m.setMatrixAt(i, tmp.matrix);
    });
    m.instanceMatrix.needsUpdate = true;
    // Shimmer: the haze breathes slightly so it reads as moving air, not smoke.
    material.opacity = .12 + Math.sin(t * 7) * .03;
    if (ring.current) {
      const pulse = 1 + Math.sin(t * 2.4) * .04;
      ring.current.scale.setScalar(pulse);
    }
  });
  const radius = Math.min(2.4, .35 + Math.sqrt(Math.max(0, massFlow)) * .4);
  return (
    <>
      <instancedMesh ref={mesh} args={[undefined, undefined, count]} material={material} frustumCulled={false}
        renderOrder={3}>
        <circleGeometry args={[1, low ? 10 : 18]} />
      </instancedMesh>
      {flammable && (
        <mesh ref={ring} position={[position[0], .014, position[2]]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={1}>
          <ringGeometry args={[radius * .94, radius, low ? 32 : 64]} />
          <meshBasicMaterial color="#e5484d" transparent opacity={.75} depthWrite={false} />
        </mesh>
      )}
    </>
  );
}
