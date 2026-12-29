import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ThreeEvent, useFrame, useThree } from "@react-three/fiber";
import { Billboard, Html, OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import { catalog } from "../domain/catalog";
import {
  componentEuler, isConnectablePort, isSealed, portDirection, sealedConnections, dropPart, snapPlacement, worldPort,
} from "../domain/placement";
import type { PlacementProbe } from "../domain/placement";
import { variantFor } from "../domain/materials";
import type { ComponentEntity, ComponentType, Connection, Vec3 } from "../domain/types";
import { newPart, useStore } from "../state/stores";
import { waterEntries } from "./flow";
import { dashMaterial, FLOOR, flatMaterial, MARK, snapMaterial, trimMaterial } from "./materials";
import { builtInPieces, useModel } from "./models";
import { noRaycast, PartFlow, PartShape } from "./Parts";
import { solidLayers } from "./screen";
import { touchShadows } from "./shadows";
import { ContactShadow } from "./Stage";
import { throttledWrite } from "./throttle";
import { WaterJet } from "./Water";
import { Debris } from "./Burst";
import { burstOpening } from "../domain/burst";

type Controls = THREE.EventDispatcher & { target: THREE.Vector3; enabled: boolean; update: () => void };
const vec = (v: THREE.Vector3): Vec3 => [v.x, v.y, v.z];
const UP = new THREE.Vector3(0, 1, 0);
/** Height in pixels to keep clear for the toolbar when framing the network. */
const TOOLBAR = 70;
/** Condition in percent below which a part gets a tag in the scene. */
const WORN = 65;
const X = new THREE.Vector3(1, 0, 0);
const dot = new THREE.SphereGeometry(1, 16, 12);
const rod = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true);
const square = new THREE.PlaneGeometry(1, 1);

/** Smoothly animated exploded-view factor (critically damped toward the target). */
function useExplodeFactor() {
  const target = useStore((s) => s.explode);
  const invalidate = useThree((s) => s.invalidate);
  const [k, setK] = useState(target);
  const current = useRef(target);
  useEffect(() => invalidate(), [target, invalidate]);
  useFrame((_, dt) => {
    if (current.current === target) return;
    current.current = Math.abs(current.current - target) < .002
      ? target
      : THREE.MathUtils.damp(current.current, target, 7, Math.min(dt, 1 / 30));
    setK(current.current);
    touchShadows(300);
    invalidate();
  });
  return k;
}

/** Glides the camera to show the whole network. Any manual camera input stops it. */
function useFraming(components: ComponentEntity[]) {
  const { camera, gl, invalidate, size } = useThree();
  const controls = useThree((s) => s.controls) as unknown as Controls | null;
  const goal = useRef<{ target: THREE.Vector3; position: THREE.Vector3 } | null>(null);
  const latest = useRef(components);
  latest.current = components;
  const loadedProject = useStore((s) => s.projectId);

  const frame = useCallback((instant = false) => {
    if (!controls || !latest.current.length) return;
    const bounds = new THREE.Box3();
    latest.current.forEach((c) => {
      bounds.expandByPoint(new THREE.Vector3(...c.position));
      c.ports.forEach((p) => bounds.expandByPoint(worldPort(c, p)));
    });
    const sphere = bounds.getBoundingSphere(new THREE.Sphere());
    // Fit the bounding sphere in the narrower of the two view angles: d = r / sin(fov / 2).
    const half = THREE.MathUtils.degToRad((camera as THREE.PerspectiveCamera).fov) / 2;
    // The toolbar floats over the top of the canvas: fit the network into what is left below it.
    const tall = Math.max(1, size.height), free = Math.max(.6, 1 - TOOLBAR / tall);
    const narrow = Math.atan(Math.tan(half) * Math.min(free, size.width / tall));
    const distance = THREE.MathUtils.clamp((sphere.radius + .5) / Math.sin(narrow), 4, 58);
    const direction = camera.position.clone().sub(controls.target).normalize();
    if (direction.lengthSq() < .5) direction.set(.55, .5, .65).normalize();
    // Looking a little above the network moves it down by half the height of the toolbar.
    const up = UP.clone().addScaledVector(direction, -UP.dot(direction)).normalize();
    const target = sphere.center.clone().addScaledVector(up, distance * Math.tan(half) * (1 - free));
    goal.current = { target, position: target.clone().addScaledVector(direction, distance) };
    if (instant) {
      controls.target.copy(goal.current.target);
      camera.position.copy(goal.current.position);
      controls.update();
      goal.current = null;
    }
    invalidate();
  }, [camera, controls, invalidate, size.width, size.height]);

  const framed = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!controls || framed.current === loadedProject) return;
    framed.current = loadedProject;
    frame(true);
  }, [controls, loadedProject, frame]);
  useEffect(() => {
    const onFrame = () => frame();
    const stop = () => {
      goal.current = null;
    };
    const element = gl.domElement;
    window.addEventListener("pipelab:frame-scene", onFrame);
    element.addEventListener("pointerdown", stop);
    element.addEventListener("wheel", stop, { passive: true });
    return () => {
      window.removeEventListener("pipelab:frame-scene", onFrame);
      element.removeEventListener("pointerdown", stop);
      element.removeEventListener("wheel", stop);
    };
  }, [frame, gl]);
  useFrame((_, dt) => {
    if (!goal.current || !controls) return;
    const step = 1 - Math.exp(-6 * Math.min(dt, 1 / 30));
    controls.target.lerp(goal.current.target, step);
    camera.position.lerp(goal.current.position, step);
    controls.update();
    if (camera.position.distanceTo(goal.current.position) < .01) goal.current = null;
    invalidate();
  });
}

/** Parts of the preview get fixed names, so they are not rebuilt on every pointer move. */
const previewMaker = {
  elbow: (pose: { position: Vec3; rotation3: Vec3 }, edge: Connection): ComponentEntity => ({
    ...newPart("curved-pipe", pose), id: `preview:${edge.id}`,
  }),
  id: (edge?: Connection, half?: string) => `preview:${edge?.id ?? ""}:${half ?? ""}`,
};

type Drag = { id: string; position: Vec3; moved: boolean };

/**
 * Dragging a part. The part follows the pointer locally at full speed; the store
 * (and through it the server) gets about ten writes a second and always the last one.
 */
function useDrag() {
  const { camera, gl } = useThree();
  const controls = useThree((s) => s.controls) as unknown as Controls | null;
  const [drag, setDrag] = useState<Drag | null>(null);
  const end = useRef<(() => void) | null>(null);
  useEffect(() => () => end.current?.(), []);

  const begin = useCallback((id: string, event: ThreeEvent<PointerEvent>) => {
    end.current?.();
    const { setInteracting, move } = useStore.getState();
    const grab = event.point.clone();
    const down = { x: event.clientX, y: event.clientY };
    const pointer = event.pointerId;
    const raycaster = new THREE.Raycaster();
    let start: Vec3 | null = null;
    let last: Vec3 | null = null;
    const writer = throttledWrite((position: Vec3) => move(id, position));
    if (controls) controls.enabled = false;
    setInteracting(id);

    const onMove = (e: PointerEvent) => {
      if (e.pointerId !== pointer) return;
      // A click that wobbles a little must not move the part.
      if (!start) {
        if (Math.hypot(e.clientX - down.x, e.clientY - down.y) < 4) return;
        const part = useStore.getState().components.find((c) => c.id === id);
        if (!part) return finish();
        start = part.position;
      }
      const rect = gl.domElement.getBoundingClientRect();
      raycaster.setFromCamera(
        new THREE.Vector2(
          (e.clientX - rect.left) / rect.width * 2 - 1,
          -((e.clientY - rect.top) / rect.height) * 2 + 1,
        ),
        camera,
      );
      const axis = document.body.dataset.moveAxis;
      // Slide over a level plane, or over an upright one facing the camera for height.
      const normal = axis === "y"
        ? camera.getWorldDirection(new THREE.Vector3()).setY(0).normalize()
        : UP;
      if (normal.lengthSq() < .5) return;
      const hit = raycaster.ray.intersectPlane(
        new THREE.Plane().setFromNormalAndCoplanarPoint(normal, grab),
        new THREE.Vector3(),
      );
      // Near the horizon a tiny movement would throw the part far away.
      if (!hit || hit.distanceTo(camera.position) > 90) return;
      const by = hit.sub(grab);
      last = [
        start[0] + (axis === "y" || axis === "z" ? 0 : by.x),
        start[1] + (axis === "y" ? by.y : 0),
        start[2] + (axis === "x" || axis === "y" ? 0 : by.z),
      ];
      touchShadows(300);
      setDrag({ id, position: last, moved: true });
      writer.push(last);
    };
    const finish = () => {
      if (end.current !== finish) return;
      end.current = null;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("blur", finish);
      // The last position goes out before remote updates are let in again.
      writer.finish();
      if (last) useStore.getState().drop(id, last, vec(camera.position));
      setInteracting(null);
      if (controls) controls.enabled = true;
      setDrag(null);
    };
    const onUp = (e: PointerEvent) => {
      if (e.pointerId === pointer) finish();
    };
    end.current = finish;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    window.addEventListener("blur", finish);
    setDrag({ id, position: [0, 0, 0], moved: false });
  }, [camera, controls, gl]);
  const stop = useCallback(() => end.current?.(), []);
  return { drag, begin, stop };
}

/** The joint between two parts: a coupling when they meet, a dashed lead when they do not. */
const Joint = memo(function Joint({ a, b, edge, exploded, wet, low }: {
  a: ComponentEntity;
  b: ComponentEntity;
  edge: Connection;
  exploded: boolean;
  wet: boolean;
  low: boolean;
}) {
  const disconnect = useStore((s) => s.disconnect);
  const model = useModel("coupling_union");
  const pieces = model === null ? builtInPieces("coupling_union") : model;
  const pa = a.ports.find((p) => p.id === edge.fromPort), pb = b.ports.find((p) => p.id === edge.toPort);
  const from = pa ? worldPort(a, pa) : new THREE.Vector3(...a.position);
  const to = pb ? worldPort(b, pb) : new THREE.Vector3(...b.position);
  const delta = to.clone().sub(from);
  const gap = delta.length();
  const middle = from.clone().add(to).multiplyScalar(.5);
  const aligned = !exploded && isSealed(edge, a, b);
  const k = Math.max(variantFor(a.diameter).scale, variantFor(b.diameter).scale);
  const outward = pa ? portDirection(a.type, pa).applyEuler(componentEuler(a)) : X.clone();
  const facing = new THREE.Quaternion().setFromUnitVectors(X, aligned ? outward : X);
  const lead = new THREE.Quaternion().setFromUnitVectors(UP, gap > 1e-6 ? delta.clone().normalize() : UP);
  const color = exploded ? "#aab6c6" : "#ff9a4d";
  return (
    <>
      <group
        position={middle}
        onDoubleClick={(e) => {
          e.stopPropagation();
          disconnect(a.id, b.id);
        }}
      >
      {aligned
        ? (
          <group quaternion={facing} scale={[Math.max(k, gap / .144), k, k]}>
            {pieces?.map((p, i) => (
              <mesh key={i} geometry={p.geometry} material={trimMaterial(p.slot)} layers={solidLayers} castShadow receiveShadow />
            ))}
          </group>
        )
        : (
          <group quaternion={lead}>
            <mesh geometry={rod} material={dashMaterial(color, gap)} scale={[.022, gap, .022]} raycast={noRaycast} />
            {/* Not drawn: a comfortable target for the double click. */}
            <mesh geometry={rod} scale={[.12, gap, .12]} visible={false} />
          </group>
        )}
      </group>
      {!aligned && !exploded && gap < .3 && (
        <mesh position={middle} geometry={dot} material={flatMaterial(color, 1, true)} scale={.12} raycast={noRaycast} renderOrder={9} />
      )}
    </>
  );
});

const PortMarkers = memo(function PortMarkers({ component: c, used, active }: { component: ComponentEntity; used: Set<string>; active: boolean }) {
  return (
    <>
      {c.ports.filter((p) => isConnectablePort(c.type, p.id) && !used.has(`${c.id}:${p.id}`)).map((p) => (
        <mesh
          key={p.id}
          position={p.position}
          geometry={dot}
          material={flatMaterial(active ? MARK : "#aebbcd", active ? 1 : .8, active)}
          scale={active ? .085 : .06}
          raycast={noRaycast}
          renderOrder={active ? 9 : 0}
        />
      ))}
    </>
  );
});

const AXIS_COLOR = { x: "#d0573f", y: "#3f9a5f", z: "#3a77c2" } as const;
/** Shows the locked axis while a part is dragged along it. */
function AxisGuide({ position }: { position: Vec3 }) {
  const axis = document.body.dataset.moveAxis as keyof typeof AXIS_COLOR | undefined;
  if (!axis || !AXIS_COLOR[axis]) return null;
  return (
    <mesh
      position={position}
      rotation={axis === "x" ? [0, 0, Math.PI / 2] : axis === "z" ? [Math.PI / 2, 0, 0] : [0, 0, 0]}
      geometry={rod}
      material={flatMaterial(AXIS_COLOR[axis], .75, true)}
      scale={[.012, 14, .012]}
      raycast={noRaycast}
    />
  );
}

function ghostFor(type: ComponentType, custom: { name: string; id: string; material: string; maxPressure: number } | null): ComponentEntity {
  const definition = catalog.find((item) => item.type === type)!;
  const asset = type === "custom" ? custom : null;
  return {
    id: "ghost",
    type,
    name: asset?.name ?? definition.name,
    customAssetId: asset?.id,
    position: [0, 0, 0],
    rotation: 0,
    material: asset?.material ?? String(definition.properties.material),
    diameter: .25,
    length: 2,
    maxPressure: asset?.maxPressure ?? 70,
    pressureLoss: 0,
    flowResistance: 1,
    open: true,
    opening: 1,
    ports: definition.ports,
    status: "normal",
    pressure: 0,
    flow: 0,
  };
}

export function SceneContents({ low, onAnimated }: { low: boolean; onAnimated: (animated: boolean) => void }) {
  const stored = useStore((s) => s.components);
  const running = useStore((s) => s.running);
  const pressure = useStore((s) => s.pressure);
  const leaks = useStore((s) => s.leaks);
  const placing = useStore((s) => s.placing);
  const selected = useStore((s) => s.selected);
  const storedConnections = useStore((s) => s.connections);
  const connectionMode = useStore((s) => s.connectionMode);
  const activeCustom = useStore((s) => s.activeCustom);
  const rotation3 = useStore((s) => s.placementRotation3);
  const setPlacementRotation3 = useStore((s) => s.setPlacementRotation3);
  const place = useStore((s) => s.place);
  const move = useStore((s) => s.move);
  const remove = useStore((s) => s.remove);
  const setRotation3 = useStore((s) => s.setRotation3);
  const { camera, gl } = useThree();
  const controls = useThree((s) => s.controls) as unknown as Controls | null;
  const [hovered, setHovered] = useState<string | null>(null);
  const [probe, setProbe] = useState<PlacementProbe | null>(null);
  const { drag, begin, stop } = useDrag();
  const k = useExplodeFactor();
  const exploded = k > .01;

  // While a part is dragged, the scene shows exactly what letting go would do: near an open end it
  // jumps into place, with an elbow at a corner. Nothing is saved until then.
  const magnet = useMemo(() => {
    const part = drag?.moved ? stored.find((c) => c.id === drag.id) : undefined;
    return part
      ? dropPart({ ...part, position: drag!.position }, stored, storedConnections, previewMaker, vec(camera.position))
      : null;
  }, [drag, stored, storedConnections, camera]);
  const live = magnet?.components ?? stored;
  const connections = magnet?.connections ?? storedConnections;
  // Exploded view: p' = p + s·k·(p − c), c = assembly centroid. Purely a view
  // transform; stored positions and connections are never changed.
  const components = useMemo(() => {
    if (!exploded || !live.length) return live;
    const centre = live.reduce((sum, c) => sum.add(new THREE.Vector3(...c.position)), new THREE.Vector3())
      .divideScalar(live.length);
    return live.map((c) => {
      const p = new THREE.Vector3(...c.position);
      const offset = p.clone().sub(centre).multiplyScalar(.85 * k);
      // Lift parts slightly so stacked joints separate vertically too.
      offset.y += k * .45;
      return { ...c, position: vec(p.add(offset)) };
    });
  }, [live, exploded, k]);
  const byId = useMemo(() => new Map(components.map((c) => [c.id, c])), [components]);
  const used = useMemo(
    () => new Set(sealedConnections(live, connections).flatMap((c) => [`${c.fromComponent}:${c.fromPort}`, `${c.toComponent}:${c.toPort}`])),
    [live, connections],
  );
  const entries = useMemo(() => waterEntries(stored, storedConnections), [stored, storedConnections]);
  useFraming(components);
  const spread = useStore((s) => s.explode > 0);
  const wasSpread = useRef(spread);
  useEffect(() => {
    if (wasSpread.current === spread) return;
    wasSpread.current = spread;
    // Fit the view again once the parts have moved apart or back together.
    const timer = window.setTimeout(() => window.dispatchEvent(new Event("pipelab:frame-scene")), 700);
    return () => window.clearTimeout(timer);
  }, [spread]);

  const wet = running && !exploded && pressure > 0;
  const animated = Boolean(placing) || Boolean(drag) ||
    (wet && (leaks.length > 0 || components.some((c) => c.flow > 0)));
  useEffect(() => onAnimated(animated), [animated, onAnimated]);

  useEffect(() => {
    if (!hovered || placing) return;
    document.body.style.cursor = "pointer";
    return () => {
      document.body.style.cursor = "";
    };
  }, [hovered, placing]);

  // Mouse-driven placement: the ghost floats at `depth` along the mouse ray.
  // Mouse left/right/up/down moves it on screen; the wheel pushes it farther
  // or pulls it nearer. A click (without dragging) places it.
  const placement = useRef({
    depth: 12,
    ndc: new THREE.Vector2(),
    down: null as null | { x: number; y: number },
  });
  useEffect(() => {
    if (!placing) {
      setProbe(null);
      return;
    }
    const element = gl.domElement;
    const state = placement.current;
    state.depth = camera.position.distanceTo(controls?.target ?? new THREE.Vector3());
    const raycaster = new THREE.Raycaster();
    const read = (): PlacementProbe => {
      raycaster.setFromCamera(state.ndc, camera);
      const { origin, direction } = raycaster.ray;
      const point = origin.clone().addScaledVector(direction, state.depth);
      const grid = (n: number) => Math.round(n * 4) / 4;
      return {
        kind: "ray",
        origin: vec(origin),
        direction: vec(direction),
        point: [grid(point.x), Math.max(.15, grid(point.y)), grid(point.z)],
      };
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
      setProbe(read());
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      toNdc(e);
      state.depth = THREE.MathUtils.clamp(state.depth * (1 + Math.sign(e.deltaY) * .08), 2, 60);
      setProbe(read());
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
      const s = useStore.getState();
      if (s.placing) s.place(s.placing, read(), s.placementRotation3[1], s.placementRotation3);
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

  useEffect(() => {
    const handleDrop = (event: Event) => {
      const detail = (event as CustomEvent<{ type: ComponentType; clientX: number; clientY: number }>).detail;
      const rect = gl.domElement.getBoundingClientRect();
      if (!detail || rect.width === 0 || rect.height === 0) return;
      const raycaster = new THREE.Raycaster();
      raycaster.setFromCamera(
        new THREE.Vector2(
          (detail.clientX - rect.left) / rect.width * 2 - 1,
          -((detail.clientY - rect.top) / rect.height) * 2 + 1,
        ),
        camera,
      );
      const point = raycaster.ray.intersectPlane(new THREE.Plane(UP, 0), new THREE.Vector3());
      if (!point) return;
      place(detail.type, [Math.round(point.x * 2) / 2, .2, Math.round(point.z * 2) / 2], rotation3[1], rotation3);
    };
    window.addEventListener("pipelab:drop-component", handleDrop);
    return () => window.removeEventListener("pipelab:drop-component", handleDrop);
  }, [camera, gl, place, rotation3]);

  useEffect(() => {
    const keyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLElement &&
        ["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName)
      ) return;
      // Leave browser shortcuts such as Ctrl+R and Ctrl+S alone.
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const key = e.key.toLowerCase();
      const current = stored.find((c) => c.id === selected);
      if (key === "q" || key === "e" || key === "r") {
        const axis = document.body.dataset.rotateAxis ?? "y";
        const i = axis === "x" ? 0 : axis === "y" ? 1 : 2;
        if (placing) {
          const r: Vec3 = [...useStore.getState().placementRotation3];
          r[i] += Math.PI / 2;
          setPlacementRotation3(r);
        } else if (current) {
          const r: Vec3 = current.rotation3 ? [...current.rotation3] : [0, current.rotation, 0];
          r[i] += Math.PI / 2;
          setRotation3(current.id, r);
        }
      }
      if (e.key === "Escape") {
        useStore.getState().setPlacing(null);
        stop();
      }
      if ((e.key === "Delete" || e.key === "Backspace") && selected) {
        e.preventDefault();
        stop();
        remove(selected);
      }
      if (current && !exploded && !drag && ["arrowleft", "arrowright", "arrowup", "arrowdown", "w", "s"].includes(key)) {
        e.preventDefault();
        const axis = document.body.dataset.moveAxis;
        const p: Vec3 = [...current.position];
        const step = .5;
        const locked = axis === "x" ? 0 : axis === "y" ? 1 : axis === "z" ? 2 : null;
        if (locked !== null) p[locked] += ["arrowleft", "arrowdown", "s"].includes(key) ? -step : step;
        else if (key === "arrowleft") p[0] -= step;
        else if (key === "arrowright") p[0] += step;
        else if (key === "arrowup") p[2] -= step;
        else if (key === "arrowdown") p[2] += step;
        else p[1] += key === "w" ? step : -step;
        move(current.id, p);
      }
      if (key === "x" || key === "y" || key === "z") document.body.dataset.moveAxis = key;
    };
    window.addEventListener("keydown", keyDown);
    return () => window.removeEventListener("keydown", keyDown);
  }, [placing, selected, stored, exploded, drag, move, remove, setRotation3, setPlacementRotation3, stop]);

  const press = (c: ComponentEntity) => (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0) return;
    // While placing, the canvas-level handler puts the new part down.
    e.stopPropagation();
    if (placing) return;
    const s = useStore.getState();
    if (connectionMode) {
      if (s.selected && s.selected !== c.id) s.connect(s.selected, c.id);
      else s.setSelected(c.id);
      return;
    }
    s.setSelected(c.id);
    if (!exploded) begin(c.id, e);
  };

  const ghost = useMemo(() => placing ? ghostFor(placing, activeCustom) : null, [placing, activeCustom]);
  const snap = placing && probe ? snapPlacement(placing, probe, rotation3, stored, connections) : null;
  const snapColor = snap?.splice ? "#ff8a3d" : MARK;

  return (
    <>
      {connections.map((edge) => {
        const a = byId.get(edge.fromComponent), b = byId.get(edge.toComponent);
        return a && b && (
          <Joint key={edge.id} a={a} b={b} edge={edge} exploded={exploded} wet={wet} low={low} />
        );
      })}
      {components.map((c) => {
        const isSelected = selected === c.id;
        const entry = entries.get(c.id);
        const health = c.health ?? 100;
        return (
          <group key={c.id}>
            <group
              position={c.position}
              rotation={c.rotation3 ?? [0, c.rotation, 0]}
              onPointerDown={press(c)}
              onPointerOver={(e) => {
                e.stopPropagation();
                setHovered(c.id);
              }}
              onPointerOut={() => setHovered((id) => id === c.id ? null : id)}
            >
              <PartShape
                component={c}
                highlight={isSelected ? "selected" : hovered === c.id && !placing && !drag ? "hover" : null}
              />
              {wet && c.flow > 0 && entry && c.status !== "failed" && <PartFlow component={c} entry={entry} />}
              {!exploded && <PortMarkers component={c} used={used} active={Boolean(placing) || connectionMode || Boolean(drag?.moved)} />}
            </group>
            <ContactShadow component={c} />
            {c.burst && !exploded && <Debris component={c} flying={wet} />}
            {/* The inspector shows the condition too; here it matters only once the part is worn. */}
            {!exploded && isSelected && !placing && (health < WORN || c.type === "tap") && (
              <Html zIndexRange={[4, 0]} center position={[c.position[0], c.position[1] + 1.15, c.position[2]]} style={{ pointerEvents: "none" }}>
                {health < WORN && (
                  <div className={`health-marker ${health < 35 ? "low" : "mid"}`}>
                    <span>Condition {Math.round(health)}%</span>
                    <div className="health-track">
                      <i style={{ width: `${Math.max(0, health)}%` }} />
                    </div>
                  </div>
                )}
                {c.type === "tap" && (
                  <div style={{ textAlign: "center", marginTop: 4 }}>
                    <span className={`tap-state-tag ${c.open ? "open" : "closed"}`}>
                      {c.open ? "Outlet open" : "Outlet closed"}
                    </span>
                  </div>
                )}
              </Html>
            )}
            {k > .35 && (
              <Html
                zIndexRange={[4, 0]}
                center
                position={[c.position[0], c.position[1] + .95, c.position[2]]}
                style={{ pointerEvents: "none", opacity: Math.min(1, (k - .35) * 3) }}
              >
                <span className="explode-label">
                  {c.name}
                  <small>{c.material}</small>
                </span>
              </Html>
            )}
          </group>
        );
      })}
      {/* A tap behind a valve that was just closed stops before the next simulation arrives. */}
      {wet && leaks.filter((leak) => entries.has(leak.component_id)).map((leak) => {
        const c = byId.get(leak.component_id);
        const port = c?.ports.find((p) => p.id === leak.port_id);
        const outlet = leak.kind === "outlet";
        const opening = c && leak.kind === "break" ? burstOpening(c) : null;
        const direction: Vec3 = outlet
          ? [0, -1, 0]
          : c && opening
          ? vec(new THREE.Vector3(...opening.direction).applyEuler(componentEuler(c)))
          : c && port
          ? vec(portDirection(c.type, port).applyEuler(componentEuler(c)))
          : [0, 1, 0];
        return (
          <WaterJet
            key={`${leak.component_id}-${leak.port_id}`}
            position={c && opening ? vec(new THREE.Vector3(...opening.at).applyEuler(componentEuler(c)).add(new THREE.Vector3(...c.position))) : leak.position}
            direction={direction}
            kind={outlet ? "outlet" : leak.kind === "break" ? "break" : "leak"}
            pressure={leak.pressure}
            low={low}
          />
        );
      })}
      {drag?.moved && <AxisGuide position={drag.position} />}
      {magnet?.target && (
        <Billboard position={magnet.target}>
          <mesh geometry={square} material={snapMaterial(MARK)} scale={.95} raycast={noRaycast} renderOrder={10} />
        </Billboard>
      )}
      {ghost && snap && (
        <>
          <group position={snap.position} rotation={snap.rotation3}>
            <PartShape component={ghost} ghost />
          </group>
          {snap.target
            ? (
              <Billboard position={snap.target}>
                <mesh geometry={square} material={snapMaterial(snapColor)} scale={.95} raycast={noRaycast} renderOrder={10} />
              </Billboard>
            )
            : (
              <mesh
                geometry={square}
                material={snapMaterial("#aebbcd")}
                position={[snap.position[0], FLOOR + .01, snap.position[2]]}
                rotation={[-Math.PI / 2, 0, 0]}
                scale={.8}
                raycast={noRaycast}
              />
            )}
        </>
      )}
      <OrbitControls
        makeDefault
        enableDamping={!low}
        enableZoom={!placing}
        minDistance={3}
        maxDistance={60}
        maxPolarAngle={Math.PI / 1.95}
        dampingFactor={.09}
        zoomSpeed={.8}
        rotateSpeed={.65}
        panSpeed={.8}
        screenSpacePanning
      />
    </>
  );
}
