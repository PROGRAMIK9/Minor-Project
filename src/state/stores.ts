import { create } from "zustand";
import { catalog } from "../domain/catalog";
import type { Diagnostic } from "../domain/simulation";
import type {
  ComponentEntity,
  ComponentType,
  Connection,
  CustomAsset,
  Vec3,
} from "../domain/types";
import {
  attachPort,
  cornerPose,
  depthFromSource,
  isConnectablePort,
  isCorner,
  portOutward,
  portsSeal,
  repairTapOutlets,
  worldPort as portWorld,
  realignFrom,
  sealedConnections,
  corneredEdges,
  dropPart,
  insertElbows,
  snapPlacement,
} from "../domain/placement";
import type { PlacementProbe, PlacementSnap, Rebuilt } from "../domain/placement";
import * as THREE from "../domain/vectors";
import { projectApi } from "../services/api";
import type {
  ApiComponent,
  ApiConnection,
  ApiEvent,
  ApiSimulation,
  SimulatedLeak,
} from "../services/api";
import {
  bumpVersion,
  createComponent,
  createConnection,
  isHeld,
  markSkipped,
  mergeComponent,
  mergeProject,
  PROJECT_KEY,
  removeComponent,
  removeConnection,
  saveComponent,
  savePressure,
  saveTransform,
  saveValve,
  setInteraction,
  setReleaseHandler,
  syncVersion,
} from "./sync";
import { storeAsset } from "../services/assetStorage";
import {
  flowResistance,
  hasVariants,
  ratedPressure,
  VARIANTS,
} from "../domain/materials";

export type Quality = "auto" | "high" | "low";
export type PerfStats = { fps: number; calls: number; triangles: number; dpr: number };
const id = () => crypto.randomUUID();
const initial: ComponentEntity[] = [
  {
    id: "tank-main",
    type: "tank",
    name: "Water Cylinder",
    position: [-4, 1.1, 0],
    rotation: 0,
    rotation3: [0, 0, 0],
    material: "Steel",
    diameter: .5,
    length: 1,
    maxPressure: 200,
    pressureLoss: 0,
    flowResistance: 0,
    open: true,
    opening: 1,
    ports: catalog[4].ports,
    status: "normal",
    pressure: 40,
    flow: 0,
  },
  {
    id: "pipe-main",
    type: "pipe",
    name: "Rising Pipe",
    position: [-3.41, 2.35, 0],
    rotation: 0,
    rotation3: [0, 0, Math.PI / 2],
    material: "PVC",
    diameter: .25,
    length: 2,
    maxPressure: 70,
    pressureLoss: 2,
    flowResistance: 1,
    open: true,
    opening: 1,
    ports: catalog[0].ports,
    status: "normal",
    pressure: 38,
    flow: 0,
  },
  {
    id: "elbow-main",
    type: "curved-pipe",
    name: "Top Elbow",
    ...cornerPose(catalog[1].ports[0], catalog[1].ports[1], new THREE.Vector3(-3.41, 3.35, 0),
      new THREE.Vector3(0, 1, 0), new THREE.Vector3(-1, 0, 0)),
    rotation: 0,
    material: "PVC",
    diameter: .25,
    length: 1.2,
    maxPressure: 70,
    pressureLoss: 2,
    flowResistance: 1,
    open: true,
    opening: 1,
    ports: catalog[1].ports,
    status: "normal",
    pressure: 38,
    flow: 0,
  },
  {
    id: "valve-main",
    type: "valve",
    name: "Ball Valve",
    position: [-2.4, 3.97, 0],
    rotation: 0,
    rotation3: [0, 0, 0],
    material: "Brass",
    diameter: .25,
    length: 1,
    maxPressure: 150,
    pressureLoss: 1,
    flowResistance: 2,
    open: true,
    opening: 1,
    ports: catalog[2].ports,
    status: "normal",
    pressure: 37,
    flow: 0,
  },
  {
    id: "pipe-upper",
    type: "pipe",
    name: "Outlet Pipe",
    position: [-1.01, 3.97, 0],
    rotation: 0,
    rotation3: [0, 0, 0],
    material: "PVC",
    diameter: .25,
    length: 2,
    maxPressure: 70,
    pressureLoss: 2,
    flowResistance: 1,
    open: true,
    opening: 1,
    ports: catalog[0].ports,
    status: "normal",
    pressure: 36,
    flow: 0,
  },
  {
    id: "tap-main",
    type: "tap",
    name: "Outlet",
    position: [.49, 3.97, 0],
    rotation: 0,
    rotation3: [0, 0, 0],
    material: "Chrome",
    diameter: .25,
    length: 1,
    maxPressure: 120,
    pressureLoss: 0,
    flowResistance: 1,
    open: true,
    opening: 1,
    ports: catalog[3].ports,
    status: "normal",
    pressure: 36,
    flow: 0,
  },
];
const initialConnections: Connection[] = [
  {
    id: "c1",
    fromComponent: "tank-main",
    fromPort: "inlet",
    toComponent: "pipe-main",
    toPort: "inlet",
  },
  {
    id: "c2",
    fromComponent: "pipe-main",
    fromPort: "outlet",
    toComponent: "elbow-main",
    toPort: "inlet",
  },
  {
    id: "c5",
    fromComponent: "elbow-main",
    fromPort: "outlet",
    toComponent: "valve-main",
    toPort: "inlet",
  },
  {
    id: "c3",
    fromComponent: "valve-main",
    fromPort: "outlet",
    toComponent: "pipe-upper",
    toPort: "inlet",
  },
  {
    id: "c4",
    fromComponent: "pipe-upper",
    fromPort: "outlet",
    toComponent: "tap-main",
    toPort: "inlet",
  },
];
export function newPart(
  type: ComponentType,
  pose: { position: Vec3; rotation3: Vec3 },
  custom: CustomAsset | null = null,
): ComponentEntity {
  const def = catalog.find((c) => c.type === type)!;
  return {
    id: id(),
    type,
    name: custom?.name ?? def.name,
    position: pose.position,
    rotation: pose.rotation3[1],
    rotation3: pose.rotation3,
    material: custom?.material ?? String(def.properties.material),
    diameter: Number(def.properties.diameter ?? .25),
    length: Number(def.properties.length ?? 1),
    maxPressure: custom?.maxPressure ?? Number(def.properties.maxPressure),
    pressureLoss: type === "pipe" || type === "curved-pipe" || type === "custom" ? 2 : type === "valve" ? 1 : 0,
    flowResistance: 1,
    open: true,
    opening: 1,
    ports: def.ports,
    status: "normal",
    pressure: 0,
    flow: 0,
    fluid: "Fresh water",
    ageDays: custom?.ageDays ?? 0,
    health: 100,
    lifeDays: 3650,
    customAssetId: custom?.id,
  };
}
/**
 * Apply a snap result for `component`: add its new edge, or splice it into an
 * existing edge, then push everything downstream so the joints line up.
 */
function applySnap(
  component: ComponentEntity,
  snap: PlacementSnap,
  components: ComponentEntity[],
  connections: Connection[],
) {
  const added: Connection[] = [];
  let removed: Connection | undefined;
  let next = connections;
  if (snap.connection) {
    added.push({ ...snap.connection, id: id(), toComponent: component.id });
  }
  if (snap.connection && snap.splice) {
    removed = connections.find((edge) => edge.id === snap.splice!.edgeId);
    next = connections.filter((edge) => edge.id !== snap.splice!.edgeId);
    added.push({
      id: id(),
      fromComponent: component.id,
      fromPort: snap.splice.newPortId,
      toComponent: snap.splice.otherComponent,
      toPort: snap.splice.otherPort,
    });
  }
  next = [...next, ...added];
  // The returned list always contains `component` (new or updated).
  const nextComponents = [
    ...components.filter((c) => c.id !== component.id).map((c) => ({ ...c })),
    component,
  ];
  const moved: ComponentEntity[] = [];
  if (snap.splice && snap.connection) {
    const ids = realignFrom(
      component.id,
      nextComponents,
      next,
      new Set([snap.connection.fromComponent]),
    );
    nextComponents.forEach((c) => {
      if (ids.has(c.id)) moved.push(c);
    });
  }
  return { components: nextComponents, connections: next, added, removed, moved };
}

type Store = {
  components: ComponentEntity[];
  connections: Connection[];
  selected: string | null;
  placing: ComponentType | null;
  placementRotation3: Vec3;
  pressure: number;
  running: boolean;
  diagnostic: Diagnostic;
  leaks: SimulatedLeak[];
  projectId: string | null;
  projectName: string;
  /** Call while a part is being dragged, so remote updates cannot move it. */
  setInteracting: (componentId: string | null) => void;
  apiStatus: "connecting" | "connected" | "error";
  apiError: string | null;
  customAssets: CustomAsset[];
  activeCustom: CustomAsset | null;
  initialize: () => Promise<void>;
  setSelected: (id: string | null) => void;
  setPlacing: (t: ComponentType | null) => void;
  setPlacementRotation3: (rotation: Vec3) => void;
  addCustomAsset: (asset: Omit<CustomAsset, "id">) => Promise<void>;
  setCustomAssets: (assets: CustomAsset[]) => void;
  selectCustomAsset: (asset: CustomAsset) => void;
  place: (
    type: ComponentType,
    position: Vec3 | PlacementProbe,
    rotation: number,
    rotation3?: Vec3,
  ) => void;
  move: (id: string, position: Vec3) => void;
  /** End of a drag: joins open ends within reach and drops joints that were pulled apart. */
  /** Lets go of a dragged part; `eye` is the camera position. */
  drop: (id: string, position: Vec3, eye?: Vec3) => void;
  rotate: (id: string, rotation: number) => void;
  setRotation3: (id: string, rotation: Vec3) => void;
  setMaterial: (id: string, material: string) => void;
  setVariant: (id: string, variantKey: string) => void;
  /** Exploded-view factor, 0 = assembled, 1 = fully exploded. */
  explode: number;
  setExplode: (k: number) => void;
  quality: Quality;
  /** What "auto" resolved to on this device. */
  resolvedQuality: "high" | "balanced" | "low";
  setQuality: (q: Quality) => void;
  setResolvedQuality: (q: "high" | "balanced" | "low") => void;
  perf: PerfStats;
  setPerf: (p: PerfStats) => void;
  /** Graphics API drawing the scene; null until it has started. */
  rendererBackend: "webgpu" | "webgl2" | "2d" | null;
  setRendererBackend: (backend: "webgpu" | "webgl2" | "2d" | null) => void;
  setFluid: (id: string, fluid: string) => void;
  setAgeDays: (id: string, ageDays: number) => void;
  align: () => void;
  connect: (a: string, b: string) => void;
  disconnect: (a: string, b: string) => void;
  setConnectionMode: (enabled: boolean) => void;
  connectionMode: boolean;
  remove: (id: string) => void;
  /** Swaps a burst part for a new one of the same kind in the same place. */
  replace: (id: string, pressure?: number) => Promise<void>;
  setPressure: (p: number) => void;
  refreshSimulation: () => Promise<void>;
  runSimulation: () => Promise<void>;
  stopSimulation: () => void;
  reset: () => Promise<void>;
  toggleValve: (id: string) => void;
};
const readyDiagnostic: Diagnostic = {
  rootCause: null,
  secondaryEffects: [],
  message: "Ready to simulate.",
  recommendation: "",
};
const syncError = (set: (partial: Partial<Store>) => void, error: unknown) =>
  set({
    apiStatus: "error",
    apiError: error instanceof Error
      ? error.message
      : "Unable to reach PipeLab API",
  });
/** New elbows. One that replaces a saved joint is named after it, so two open pages cannot add two. */
const elbowMaker = {
  elbow: (pose: { position: Vec3; rotation3: Vec3 }) => newPart("curved-pipe", pose),
  id: () => id(),
};
const repairMaker = {
  elbow: (pose: { position: Vec3; rotation3: Vec3 }, edge: Connection) => ({ ...newPart("curved-pipe", pose), id: `${edge.id}-elbow` }),
  id: (edge?: Connection, half?: string) => edge ? `${edge.id}-${half}` : id(),
};

/** Sends a rebuilt network to the server: new parts first, because joints refer to them. */
function saveRebuilt({ elbows, moved, added, removed }: Rebuilt, shared = false) {
  const projectId = useStore.getState().projectId;
  if (!projectId) return Promise.resolve();
  return Promise.all(elbows.map((c) => createComponent(projectId, c))).then(() =>
    Promise.all([
      ...removed.map((edge) =>
        removeConnection(projectId, edge.id).catch((error) => {
          if (!shared) throw error;
          scheduleRefetch();
        })
      ),
      ...added.map((edge) => createConnection(projectId, edge)),
      ...moved.map((c) => saveTransform(projectId, c)),
    ])
  ).then(() => useStore.getState().running ? useStore.getState().runSimulation() : undefined)
    .catch((error) => syncError(useStore.setState, error));
}

/** Projects saved before elbows were added automatically can hold parts that meet at a bare corner. */
function repairCorners() {
  const { components, connections } = useStore.getState();
  if (!corneredEdges(components, connections).length) return;
  const result = insertElbows(components, connections, repairMaker);
  useStore.setState({ components: result.components, connections: result.connections });
  // Two pages opening the same project both try this; the slower one finds the old joint already gone.
  void saveRebuilt(result, true);
}

let initializeInFlight = false;
let ownSimulations = 0;
let refetchTimer: ReturnType<typeof setTimeout> | undefined;
let rerunTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * Everything about a part that the simulation reads (backend/app/simulation.py): where its ports are
 * and which way they face, whether water passes, and how much it withstands. Readings are left out,
 * because they are the result: comparing them would make every run cause another one.
 */
const simulationInput = (c: ComponentEntity) => {
  const round = (values: readonly number[]) => values.map((v) => Math.round(v * 1e5) / 1e5 + 0);
  return JSON.stringify([
    c.type, c.open, round(c.position), round(c.rotation3 ?? [0, c.rotation, 0]),
    c.ports.map((p) => [p.id, round(p.position), round(p.vector ?? [])]),
    c.maxPressure, c.flowResistance, c.fluid ?? "", c.ageDays ?? 0, Boolean(c.burst),
  ]);
};
const networkInput = (s: Pick<Store, "components" | "connections" | "pressure">) =>
  JSON.stringify([
    s.pressure,
    s.components.map((c) => c.id + simulationInput(c)).sort(),
    s.connections.map((c) => [c.fromComponent, c.fromPort, c.toComponent, c.toPort].join()).sort(),
  ]);

/** Re-read the whole project, coalesced; retried when edits happen during the read. */
function scheduleRefetch(delay = 80, attempt = 0) {
  clearTimeout(refetchTimer);
  refetchTimer = setTimeout(async () => {
    const projectId = useStore.getState().projectId;
    if (!projectId) return;
    const started = syncVersion();
    try {
      const project = await projectApi.getProject(projectId);
      if (syncVersion() !== started && attempt < 3) {
        scheduleRefetch(150, attempt + 1);
        return;
      }
      const before = networkInput(useStore.getState());
      useStore.setState((s) => {
        const merged = mergeProject(s, project);
        return {
          ...merged,
          selected: merged.components.some((c) => c.id === s.selected) ? s.selected : null,
          apiStatus: "connected",
          apiError: null,
        };
      });
      // Catches edits whose own event was missed or set aside.
      if (networkInput(useStore.getState()) !== before) scheduleRerun();
    } catch (error) {
      syncError(useStore.setState, error);
    }
  }, delay);
}

/** A remote edit made the running simulation stale: recompute unless its author does first. */
function scheduleRerun() {
  if (!useStore.getState().running) return;
  clearTimeout(rerunTimer);
  rerunTimer = setTimeout(() => {
    if (useStore.getState().running) void useStore.getState().runSimulation();
  }, 500);
}

/** Apply a service event. This never writes back to the service, so events cannot loop. */
function applyEvent(event: ApiEvent) {
  const set = useStore.setState;
  switch (event.type) {
    case "component_added":
    case "component_updated": {
      if (!event.payload) return scheduleRefetch();
      const incoming = projectApi.fromComponent(event.payload as ApiComponent);
      if (isHeld(incoming.id)) return void markSkipped(incoming.id);
      bumpVersion();
      const before = useStore.getState().components.find((c) => c.id === incoming.id);
      set((s) => ({ components: mergeComponent(s.components, incoming) }));
      if (!before || simulationInput(before) !== simulationInput(incoming)) scheduleRerun();
      return;
    }
    case "component_removed": {
      const removed = (event.payload as { component_id?: string } | undefined)?.component_id;
      if (!removed) return scheduleRefetch();
      bumpVersion();
      const existed = useStore.getState().components.some((c) => c.id === removed);
      set((s) => ({
        components: s.components.filter((c) => c.id !== removed),
        connections: s.connections.filter((c) =>
          c.fromComponent !== removed && c.toComponent !== removed
        ),
        selected: s.selected === removed ? null : s.selected,
      }));
      if (existed) scheduleRerun();
      return;
    }
    case "connection_created": {
      const payload = event.payload as Partial<ApiConnection> | undefined;
      if (!payload?.id) return scheduleRefetch();
      const edge = projectApi.fromConnection(payload as ApiConnection);
      if (isHeld(edge.id)) return void markSkipped(edge.id);
      bumpVersion();
      const known = useStore.getState().connections.some((c) => c.id === edge.id);
      set((s) => ({ connections: [...s.connections.filter((c) => c.id !== edge.id), edge] }));
      if (!known) scheduleRerun();
      return;
    }
    case "connection_removed": {
      const removed = (event.payload as { connection_id?: string } | undefined)?.connection_id;
      if (!removed) return scheduleRefetch();
      bumpVersion();
      const existed = useStore.getState().connections.some((c) => c.id === removed);
      set((s) => ({ connections: s.connections.filter((c) => c.id !== removed) }));
      if (existed) scheduleRerun();
      return;
    }
    case "project_updated": {
      const payload = event.payload as { name?: string; source_pressure?: number } | undefined;
      if (!payload) return scheduleRefetch();
      if (isHeld(PROJECT_KEY)) return void markSkipped(PROJECT_KEY);
      bumpVersion();
      const changed = payload.source_pressure !== undefined &&
        payload.source_pressure !== useStore.getState().pressure;
      set((s) => ({
        projectName: payload.name ?? s.projectName,
        pressure: payload.source_pressure ?? s.pressure,
      }));
      if (changed) scheduleRerun();
      return;
    }
    case "simulation_completed": {
      const result = event.payload as ApiSimulation | undefined;
      // The request that started our own run already delivers its result.
      if (!result?.components || ownSimulations > 0) return;
      clearTimeout(rerunTimer);
      const { components, diagnostic, leaks } = projectApi.fromSimulation(result);
      set((s) => ({
        ...withReadings(s.components, components),
        diagnostic,
        leaks,
        running: s.running || !result.preview,
      }));
      return;
    }
    case "simulation_stopped":
      clearTimeout(rerunTimer);
      set({ running: false, leaks: [], diagnostic: readyDiagnostic });
      // The service also sends this after a reset, which replaces the network.
      return scheduleRefetch();
  }
}

/** Ask the service to simulate. A preview refreshes readings without starting the flow view. */
async function simulate(preview: boolean) {
  const { projectId, pressure } = useStore.getState();
  if (!projectId) return;
  clearTimeout(rerunTimer);
  ownSimulations += 1;
  try {
    const result = await projectApi.simulate(projectId, pressure, preview);
    useStore.setState((s) => ({
      ...withReadings(s.components, result.components),
      diagnostic: result.diagnostic,
      leaks: result.leaks,
      running: preview ? s.running : true,
      apiStatus: "connected",
      apiError: null,
    }));
  } catch (error) {
    syncError(useStore.setState, error);
  } finally {
    ownSimulations -= 1;
  }
}

/** Copy simulation readings only, so a result can never move or resurrect a part. */
function withReadings(current: ComponentEntity[], simulated: ComponentEntity[]) {
  const byId = new Map(simulated.map((c) => [c.id, c]));
  return {
    components: current.map((c) => {
      const r = byId.get(c.id);
      return r
        ? { ...c, pressure: r.pressure, flow: r.flow, status: r.status, burst: r.burst, health: r.health ?? c.health, lifeDays: r.lifeDays ?? c.lifeDays }
        : c;
    }),
  };
}

export const useStore = create<Store>((set, get) => ({
  components: initial,
  connections: initialConnections,
  selected: null,
  placing: null,
  placementRotation3: [0, 0, 0],
  pressure: 40,
  running: false,
  diagnostic: readyDiagnostic,
  leaks: [],
  projectId: null,
  projectName: "",
  setInteracting: setInteraction,
  apiStatus: "connecting",
  apiError: null,
  connectionMode: false,
  explode: 0,
  quality: (localStorage.getItem("pipelab.quality") as Quality | null) ?? "auto",
  resolvedQuality: "high",
  perf: { fps: 0, calls: 0, triangles: 0, dpr: 1 },
  customAssets: [],
  activeCustom: null,
  initialize: async () => {
    if (initializeInFlight) return;
    initializeInFlight = true;
    try {
      const project = await projectApi.getOrCreateProject();
      if (!project.components.length) {
        await projectApi.seed(project.id, initial, initialConnections);
      } else if (
        project.components.length === 4 && project.components.some((c) =>
          c.id === "tank-main"
        ) && project.components.some((c) => c.id === "pipe-main") &&
        project.components.some((c) => c.id === "valve-main") &&
        project.components.some((c) => c.id === "tap-main")
      ) {
        const starterIds = new Set([
          "tank-main",
          "pipe-main",
          "valve-main",
          "tap-main",
        ]);
        await Promise.all(
          project.components.filter((c) => starterIds.has(c.id)).map((c) =>
            projectApi.deleteComponent(project.id, c.id)
          ),
        );
        await projectApi.seed(project.id, initial, initialConnections);
      } else if (
        project.components.length === 5 && project.components.some((c) =>
          c.id === "tank-main"
        ) && !project.components.some((c) => c.id === "pipe-upper") &&
        project.components.some((c) => c.id === "valve-main")
      ) {
        const obsoleteIds = new Set([
          "tank-main",
          "pipe-main",
          "valve-main",
          "tap-main",
        ]);
        await Promise.all(
          project.components.filter((c) => obsoleteIds.has(c.id)).map((c) =>
            projectApi.deleteComponent(project.id, c.id)
          ),
        );
        await projectApi.seed(project.id, initial, initialConnections);
      } else if (
        project.components.length === 5 && project.components.some((c) =>
          c.id === "pipe-upper"
        ) && project.components.some((c) => c.id === "tank-main") &&
        project.components.some((c) => c.id === "valve-main")
      ) {
        const currentIds = new Set(project.components.map((c) => c.id));
        const requiredIds = new Set(initial.map((c) => c.id));
        const starterOnly = [...currentIds].every((componentId) =>
          requiredIds.has(componentId)
        );
        const risingPort = project.components.find((c) => c.id === "pipe-main")
          ?.ports.find((p) => p.id === "inlet")?.position;
        const tank = project.components.find((c) => c.id === "tank-main");
        const valve = project.components.find((c) => c.id === "valve-main");
        const risingPipe = project.components.find((c) => c.id === "pipe-main");
        const legacyStarterLayout = tank?.name === "Water Cylinder" &&
          tank.position[0] === -4 && tank.position[1] === 1.1 &&
          valve?.position[0] === -3.41 && risingPipe?.position[1] === 2.6 &&
          risingPort?.[0] === -1 && risingPort?.[1] === 0;
        if (starterOnly && legacyStarterLayout) {
          await Promise.all(
            project.components.map((c) =>
              projectApi.deleteComponent(project.id, c.id)
            ),
          );
          await projectApi.seed(project.id, initial, initialConnections);
        }
      }
      const hydrated = await projectApi.getProject(project.id);
      set({
        ...projectApi.fromProject(hydrated),
        projectId: hydrated.id,
        apiStatus: "connected",
        apiError: null,
      });
      setReleaseHandler(() => scheduleRefetch());
      repairCorners();
      projectApi.subscribe(
        project.id,
        applyEvent,
        () =>
          set({
            apiStatus: "error",
            apiError: "Live updates disconnected. Reconnecting…",
          }),
        // Anything missed while the socket was down is recovered here.
        () => scheduleRefetch(0),
      );
    } catch (error) {
      syncError(set, error);
    } finally {
      initializeInFlight = false;
    }
  },
  setSelected: (selected) => set({ selected }),
  setPlacing: (placing) =>
    set({
      placing,
      selected: null,
      connectionMode: false,
      ...(placing ? { explode: 0 } : {}),
    }),
  setPlacementRotation3: (placementRotation3) => set({ placementRotation3 }),
  setConnectionMode: (connectionMode) => set({ connectionMode, placing: null }),
  addCustomAsset: async (asset) => {
    const created = { ...asset, id: id() };
    set((s) => ({ customAssets: [...s.customAssets, created] }));
    await storeAsset(created);
  },
  setCustomAssets: (customAssets) => set({ customAssets }),
  selectCustomAsset: (asset) =>
    set({ activeCustom: asset, placing: "custom", selected: null, explode: 0 }),
  place: (type, position, rotation, rotation3) => {
    const state = get();
    const custom = type === "custom" ? state.activeCustom : null;
    const orient = rotation3 ?? [0, rotation, 0];
    const snap = snapPlacement(
      type,
      position,
      orient,
      state.components,
      state.connections,
    );
    const component = newPart(type, snap, custom);
    const result = applySnap(
      component,
      snap,
      state.components,
      state.connections,
    );
    set({
      components: result.components,
      connections: result.connections,
      placing: null,
      selected: component.id,
    });
    const projectId = get().projectId;
    if (projectId) {
      void createComponent(projectId, component).then(() =>
        Promise.all([
          result.removed
            ? removeConnection(projectId, result.removed.id)
            : undefined,
          ...result.added.map((edge) =>
            createConnection(projectId, edge)
          ),
          ...result.moved.map((c) => saveTransform(projectId, c)),
        ])
      ).catch((error) => syncError(set, error));
    }
  },
  move: (componentId, position) => {
    const component = get().components.find((c) => c.id === componentId);
    if (!component) return;
    const wasRunning = get().running;
    const updated = { ...component, position };
    set((s) => ({
      components: s.components.map((c) => c.id === componentId ? updated : c),
      ...(wasRunning ? { leaks: [], diagnostic: readyDiagnostic } : {}),
    }));
    if (get().projectId) {
      void saveTransform(get().projectId!, updated).then(() => {
        if (wasRunning) {
          void get().runSimulation();
        }
      }).catch((error) => syncError(set, error));
    }
  },
  drop: (componentId, position, eye) => {
    const state = get();
    const component = state.components.find((c) => c.id === componentId);
    if (!component) return;
    const result = dropPart({ ...component, position }, state.components, state.connections, elbowMaker, eye);
    set({ components: result.components, connections: result.connections });
    // The dragged part is always saved: the server may hold a position from halfway.
    const part = result.components.find((c) => c.id === componentId)!;
    saveRebuilt({ ...result, moved: [part, ...result.moved.filter((c) => c.id !== componentId)] });
  },
  rotate: (componentId, rotation) => {
    const component = get().components.find((c) => c.id === componentId);
    if (!component) return;
    const [x, , z] = component.rotation3 ?? [0, 0, 0];
    const updated = { ...component, rotation, rotation3: [x, rotation, z] as Vec3 };
    set((s) => ({
      components: s.components.map((c) => c.id === componentId ? updated : c),
    }));
    if (get().projectId) {
      void saveTransform(get().projectId!, updated).catch(
        (error) => syncError(set, error),
      );
    }
  },
  setRotation3: (componentId, rotation3) => {
    const component = get().components.find((c) => c.id === componentId);
    if (!component) return;
    const updated = { ...component, rotation: rotation3[1], rotation3 };
    set((s) => ({
      components: s.components.map((c) => c.id === componentId ? updated : c),
    }));
    if (get().projectId) {
      void saveTransform(get().projectId!, updated).catch(
        (error) => syncError(set, error),
      );
    }
  },
  setMaterial: (componentId, material) => {
    const component = get().components.find((c) => c.id === componentId);
    if (!component) return;
    // Material drives both the look and the pressure rating (Barlow).
    const updated = {
      ...component,
      // Another material or size means a new part.
      burst: false,
      material,
      maxPressure: component.type === "tank"
        ? component.maxPressure
        : ratedPressure(material, component.diameter),
    };
    set((s) => ({
      components: s.components.map((c) => c.id === componentId ? updated : c),
    }));
    const projectId = get().projectId;
    if (projectId) {
      void saveComponent(projectId, updated).then(() =>
        get().refreshSimulation()
      ).catch((error) => syncError(set, error));
    }
  },
  setVariant: (componentId, variantKey) => {
    const component = get().components.find((c) => c.id === componentId);
    const variant = VARIANTS.find((v) => v.key === variantKey);
    if (!component || !variant || !hasVariants(component)) return;
    const updated = {
      ...component,
      burst: false,
      diameter: variant.diameter,
      maxPressure: ratedPressure(component.material, variant.diameter),
      // Valves carry twice the resistance of plain bore at the same size.
      flowResistance: flowResistance(variant.diameter) *
        (component.type === "valve" ? 2 : 1),
    };
    set((s) => ({
      components: s.components.map((c) => c.id === componentId ? updated : c),
    }));
    const projectId = get().projectId;
    if (projectId) {
      void saveComponent(projectId, updated).then(() =>
        get().refreshSimulation()
      ).catch((error) => syncError(set, error));
    }
  },
  setExplode: (explode) =>
    set({
      explode: Math.max(0, Math.min(1, explode)),
      ...(explode > 0 ? { placing: null, connectionMode: false } : {}),
    }),
  setQuality: (quality) => {
    localStorage.setItem("pipelab.quality", quality);
    set({ quality });
  },
  setResolvedQuality: (resolvedQuality) => set({ resolvedQuality }),
  setPerf: (perf) => set({ perf }),
  rendererBackend: null,
  setRendererBackend: (rendererBackend) => set({ rendererBackend }),
  setFluid: (componentId, fluid) => {
    const component = get().components.find((c) => c.id === componentId);
    if (!component) return;
    const updated = { ...component, fluid };
    set((s) => ({
      components: s.components.map((c) => c.id === componentId ? updated : c),
    }));
    const projectId = get().projectId;
    if (projectId) {
      void saveComponent(projectId, updated).then(() =>
        get().refreshSimulation()
      ).catch((error) => syncError(set, error));
    }
  },
  setAgeDays: (componentId, ageDays) => {
    const component = get().components.find((c) => c.id === componentId);
    if (!component) return;
    const updated = { ...component, ageDays };
    set((s) => ({
      components: s.components.map((c) => c.id === componentId ? updated : c),
    }));
    const projectId = get().projectId;
    if (projectId) {
      void saveComponent(projectId, updated).then(() =>
        get().refreshSimulation()
      ).catch((error) => syncError(set, error));
    }
  },
  align: () => {
    const before = get();
    if (!before.components.length) return;
    // Clean up any part wired onto a tap's spout before aligning.
    const repair = repairTapOutlets(before.components, before.connections, id);
    if (repair.removed.length || repair.added.length) {
      set({ connections: repair.connections });
      if (before.projectId) {
        const projectId = before.projectId;
        void Promise.all([
          ...repair.removed.map((edge) => removeConnection(projectId, edge.id)),
          ...repair.added.map((edge) => createConnection(projectId, edge)),
        ]).catch((error) => syncError(set, error));
      }
    }
    const state = get();
    const next = state.components.map((c) => ({ ...c }));
    // Aligning a selected, unconnected component should snap it to the nearest
    // available port, using the same port geometry as placement.
    const selected = state.selected
      ? next.find((component) => component.id === state.selected)
      : undefined;
    const selectedEdges = selected ? state.connections.filter((edge) =>
      edge.fromComponent === selected.id || edge.toComponent === selected.id
    ) : [];
    // A terminal outlet can be re-aligned to a different nearby pipe. Ignore
    // its current edge while looking for a target, and exclude that old
    // neighbor so Align does not simply recreate the same connection.
    if (selected && (selectedEdges.length === 0 ||
      (selected.type === "tap" && selectedEdges.length === 1))) {
      const oldNeighborIds = new Set(selectedEdges.map((edge) =>
        edge.fromComponent === selected.id ? edge.toComponent : edge.fromComponent
      ));
      const remainingConnections = state.connections.filter((edge) =>
        !selectedEdges.includes(edge)
      );
      const others = next.filter((component) =>
        component.id !== selected.id && !oldNeighborIds.has(component.id)
      );
      const snap = snapPlacement(
        selected.type,
        selected.position,
        selected.rotation3 ?? [0, selected.rotation, 0],
        others,
        remainingConnections,
        Number.POSITIVE_INFINITY,
      );
      if (snap.connection) {
        const moved = {
          ...selected,
          position: snap.position,
          rotation: snap.rotation3[1],
          rotation3: snap.rotation3,
        };
        const result = applySnap(moved, snap, next, remainingConnections);
        set({ components: result.components, connections: result.connections });
        if (state.projectId) {
          const projectId = state.projectId;
          void Promise.all([
            saveTransform(projectId, moved),
            ...selectedEdges.map((edge) =>
              removeConnection(projectId, edge.id)
            ),
            result.removed
              ? removeConnection(projectId, result.removed.id)
              : undefined,
            ...result.added.map((edge) =>
              createConnection(projectId, edge)
            ),
            ...result.moved.map((c) => saveTransform(projectId, c)),
          ]).catch((error) => syncError(set, error));
        }
        return;
      }
    }
    // An end that meets another at a right angle needs an elbow between them.
    const depth = depthFromSource(next, state.connections);
    let connections = state.connections;
    const elbows: ComponentEntity[] = [], removed: Connection[] = [], added: Connection[] = [];
    for (const edge of state.connections) {
      const forward = (depth.get(edge.fromComponent) ?? Infinity) <= (depth.get(edge.toComponent) ?? Infinity);
      const up = next.find((c) => c.id === (forward ? edge.fromComponent : edge.toComponent));
      const down = next.find((c) => c.id === (forward ? edge.toComponent : edge.fromComponent));
      const upPort = up?.ports.find((p) => p.id === (forward ? edge.fromPort : edge.toPort));
      const downPort = down?.ports.find((p) => p.id === (forward ? edge.toPort : edge.fromPort));
      if (!up || !down || !upPort || !downPort) continue;
      const out = portOutward(up, upPort), back = portOutward(down, downPort);
      if (!isCorner(out, back)) continue;
      const [near, far] = catalog.find((c) => c.type === "curved-pipe")!.ports;
      const elbow = newPart("curved-pipe", cornerPose(near, far, portWorld(up, upPort), out, back));
      elbows.push(elbow);
      removed.push(edge);
      added.push(
        { id: id(), fromComponent: up.id, fromPort: upPort.id, toComponent: elbow.id, toPort: near.id },
        { id: id(), fromComponent: elbow.id, fromPort: far.id, toComponent: down.id, toPort: downPort.id },
      );
    }
    next.push(...elbows);
    if (removed.length) connections = [...connections.filter((edge) => !removed.includes(edge)), ...added];
    const root = next.find((c) => c.type === "tank") ?? next[0];
    const moved = realignFrom(root.id, next, connections);
    set({ components: next, connections });
    if (state.projectId) {
      const projectId = state.projectId;
      void Promise.all(elbows.map((c) => createComponent(projectId, c))).then(() =>
        Promise.all([
          ...removed.map((edge) => removeConnection(projectId, edge.id)),
          ...added.map((edge) => createConnection(projectId, edge)),
          ...next.filter((c) => moved.has(c.id) && !elbows.includes(c)).map((c) => saveTransform(projectId, c)),
        ])
      ).then(() => get().running ? get().runSimulation() : undefined)
        .catch((error) => syncError(set, error));
    }
  },
  connect: (a, b) => {
    if (a === b) return;
    const state = get();
    const left = state.components.find((c) => c.id === a),
      right = state.components.find((c) => c.id === b);
    if (!left || !right || state.connections.some((c) =>
      (c.fromComponent === a && c.toComponent === b) ||
      (c.fromComponent === b && c.toComponent === a)
    )) return;
    const occupied = new Set<string>();
    state.connections.forEach((edge) => {
      occupied.add(`${edge.fromComponent}:${edge.fromPort}`);
      occupied.add(`${edge.toComponent}:${edge.toPort}`);
    });
    const freePorts = (component: ComponentEntity) => component.ports.filter(
      (port) =>
        !occupied.has(`${component.id}:${port.id}`) &&
        isConnectablePort(component.type, port.id),
    );
    const leftPorts = freePorts(left), rightPorts = freePorts(right);
    if (!leftPorts.length || !rightPorts.length) {
      // One side has no open end (e.g. pipe1 already feeds the tap). Insert the
      // other part into that joint instead: pipe1 → pipe2 → tap.
      const host = leftPorts.length ? right : left;
      const inserted = host === left ? right : left;
      const insertedFree = host === left ? rightPorts : leftPorts;
      if (insertedFree.length < 2) return;
      const depth = depthFromSource(state.components, state.connections);
      const center = new THREE.Vector3(...inserted.position);
      const options = state.connections.flatMap((edge) => {
        const hostIsFrom = edge.fromComponent === host.id;
        if (!hostIsFrom && edge.toComponent !== host.id) return [];
        const mateId = hostIsFrom ? edge.toComponent : edge.fromComponent;
        if (mateId === inserted.id) return [];
        // Only push parts that are downstream of the host.
        if ((depth.get(mateId) ?? Infinity) < (depth.get(host.id) ?? Infinity)) return [];
        const port = host.ports.find((p) => p.id === (hostIsFrom ? edge.fromPort : edge.toPort));
        if (!port) return [];
        return [{ edge, port, mateId, matePort: hostIsFrom ? edge.toPort : edge.fromPort,
          distance: portWorld(host, port).distanceTo(center) }];
      }).sort((x, y) => x.distance - y.distance);
      const choice = options[0];
      if (!choice) return;
      const hostWorld = portWorld(host, choice.port);
      const [near, far] = [...insertedFree].sort((x, y) =>
        portWorld(inserted, x).distanceTo(hostWorld) - portWorld(inserted, y).distanceTo(hostWorld)
      );
      const a: Connection = { id: id(), fromComponent: host.id, fromPort: choice.port.id, toComponent: inserted.id, toPort: near.id };
      const b: Connection = { id: id(), fromComponent: inserted.id, fromPort: far.id, toComponent: choice.mateId, toPort: choice.matePort };
      const connections = [...state.connections.filter((edge) => edge !== choice.edge), a, b];
      const components = state.components.map((c) => ({ ...c }));
      // Move the inserted part onto the host's end, then push the rest along.
      realignFrom(host.id, components, connections, new Set(
        state.connections.filter((edge) => edge !== choice.edge &&
          (edge.fromComponent === host.id || edge.toComponent === host.id))
          .map((edge) => edge.fromComponent === host.id ? edge.toComponent : edge.fromComponent),
      ));
      const changed = components.filter((c, i) =>
        c.position.some((v, k) => v !== state.components[i].position[k])
      );
      set({ components, connections, connectionMode: false });
      if (state.projectId) {
        const projectId = state.projectId;
        void Promise.all([
          removeConnection(projectId, choice.edge.id),
          createConnection(projectId, a),
          createConnection(projectId, b),
          ...changed.map((c) => saveTransform(projectId, c)),
        ]).catch((error) => syncError(set, error));
      }
      return;
    }

    // When one endpoint is a newly placed, unconnected component, move it so
    // its chosen port meets the existing endpoint. Its other port stays free
    // for the rest of the network to attach to.
    const leftHasEdges = state.connections.some((edge) =>
      edge.fromComponent === a || edge.toComponent === a
    );
    const rightHasEdges = state.connections.some((edge) =>
      edge.fromComponent === b || edge.toComponent === b
    );
    const moveRight = !rightHasEdges;
    const moveLeft = !leftHasEdges && rightHasEdges;
    const worldPort = (component: ComponentEntity, port: typeof leftPorts[number]) =>
      new THREE.Vector3(...component.position).add(
        new THREE.Vector3(...port.position).applyEuler(
          new THREE.Euler(...(component.rotation3 ?? [0, component.rotation, 0])),
        ),
      );
    let best: { leftPort: typeof leftPorts[number]; rightPort: typeof rightPorts[number]; distance: number } | undefined;
    for (const leftPort of leftPorts) for (const rightPort of rightPorts) {
      const distance = worldPort(left, leftPort).distanceTo(worldPort(right, rightPort));
      if (!best || distance < best.distance) best = { leftPort, rightPort, distance };
    }
    if (!best) return;
    let moved: ComponentEntity | undefined;
    if (moveRight) moved = attachPort(right, best.rightPort, portWorld(left, best.leftPort), portOutward(left, best.leftPort));
    else if (moveLeft) moved = attachPort(left, best.leftPort, portWorld(right, best.rightPort), portOutward(right, best.rightPort));
    const connection = {
      id: id(),
      fromComponent: a,
      fromPort: best.leftPort.id,
      toComponent: b,
      toPort: best.rightPort.id,
    };
    set((s) => ({
      components: moved
        ? s.components.map((component) => component.id === moved!.id ? moved! : component)
        : s.components,
      connections: [...s.connections, connection],
      connectionMode: false,
    }));
    if (state.projectId) {
      void Promise.all([
        createConnection(state.projectId, connection),
        moved ? saveTransform(state.projectId, moved) : undefined,
      ]).catch((error) => syncError(set, error));
    }
  },
  disconnect: (a, b) => {
    const state = get();
    const connection = state.connections.find((c) =>
      (c.fromComponent === a && c.toComponent === b) ||
      (c.fromComponent === b && c.toComponent === a)
    );
    if (!connection) return;
    set((s) => ({
      connections: s.connections.filter((c) => c.id !== connection.id),
    }));
    if (state.projectId) {
      void removeConnection(state.projectId, connection.id).catch(
        (error) => syncError(set, error),
      );
    }
  },
  remove: (componentId) => {
    set((s) => ({
      components: s.components.filter((c) => c.id !== componentId),
      connections: s.connections.filter((c) =>
        c.fromComponent !== componentId && c.toComponent !== componentId
      ),
      selected: null,
    }));
    if (get().projectId) {
      void removeComponent(get().projectId!, componentId).catch(
        (error) => syncError(set, error),
      );
    }
  },
  replace: async (componentId, pressure) => {
    const { components, projectId } = get();
    const old = components.find((c) => c.id === componentId);
    if (!old || !projectId) return;
    const part: ComponentEntity = { ...old, burst: false, status: "normal", ageDays: 0, health: 100 };
    set((s) => ({
      components: s.components.map((c) => c.id === componentId ? part : c),
      leaks: [],
      diagnostic: readyDiagnostic,
      pressure: pressure ?? s.pressure,
    }));
    try {
      if (pressure !== undefined) await savePressure(projectId, pressure);
      await saveComponent(projectId, part);
      if (get().running) await get().runSimulation();
    } catch (error) {
      syncError(set, error);
    }
  },
  setPressure: (pressure) => {
    const wasRunning = get().running;
    set({
      pressure,
      ...(wasRunning ? { leaks: [], diagnostic: readyDiagnostic } : {}),
    });
    if (get().projectId) {
      void savePressure(get().projectId!, pressure).then(() => {
        if (wasRunning) {
          void get().runSimulation();
        }
      }).catch((error) => syncError(set, error));
    }
  },
  refreshSimulation: () => simulate(!get().running),
  runSimulation: async () => {
    if (!get().projectId) {
      set({
        apiStatus: "error",
        apiError: "The project has not been loaded from the API.",
      });
      return;
    }
    await simulate(false);
  },
  stopSimulation: () => {
    clearTimeout(rerunTimer);
    // The service mends burst parts as well, so the next run starts with whole ones.
    set((s) => ({
      running: false, leaks: [], diagnostic: readyDiagnostic,
      components: s.components.map((c) => c.burst ? { ...c, burst: false, status: "normal" as const } : c),
    }));
    const projectId = get().projectId;
    if (projectId) projectApi.send(projectId, "simulation_stopped", { reason: "user" });
  },
  reset: async () => {
    const projectId = get().projectId;
    if (!projectId) return;
    try {
      await projectApi.reset(projectId);
      await projectApi.seed(projectId, initial, initialConnections);
      await projectApi.updatePressure(projectId, 40);
      const project = await projectApi.getProject(projectId);
      const state = projectApi.fromProject(project);
      set({
        ...state,
        leaks: [],
        selected: null,
        placing: null,
        running: false,
        diagnostic: readyDiagnostic,
        apiStatus: "connected",
        apiError: null,
      });
    } catch (error) {
      syncError(set, error);
    }
  },
  toggleValve: (componentId) => {
    const component = get().components.find((c) => c.id === componentId);
    if (!component) return;
    const updated = { ...component, open: !component.open };
    const wasRunning = get().running;
    set((s) => ({
      components: s.components.map((c) => c.id === componentId ? updated : c),
      ...(wasRunning ? { leaks: [], diagnostic: readyDiagnostic } : {}),
    }));
    if (get().projectId) {
      void saveValve(get().projectId!, updated).then(() => {
        if (wasRunning) {
          void get().runSimulation();
        }
      }).catch((error) => syncError(set, error));
    }
  },
}));
