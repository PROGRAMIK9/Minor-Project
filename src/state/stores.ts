import { create } from "zustand";
import { catalog, defaultPressureLoss } from "../domain/catalog";
import type { Diagnostic } from "../domain/simulation";
import type {
  ComponentEntity,
  ComponentType,
  Connection,
  CustomAsset,
  Vec3,
} from "../domain/types";
import {
  depthFromSource,
  isConnectablePort,
  portDirection,
  repairTapOutlets,
  worldPort as portWorld,
  realignFrom,
  snapPlacement,
} from "../domain/placement";
import type { PlacementProbe, PlacementSnap } from "../domain/placement";
import * as THREE from "three";
import { clientId, ConflictError, projectApi } from "../services/api";
import { usePresence } from "../services/presence";
import type { HydraulicsSummary, SimulatedLeak } from "../services/api";
import { coalesce, diff, plan } from "./history";
import type { HistoryEntry, Step } from "./history";
import { storeAsset } from "../services/assetStorage";
import {
  flowResistance,
  hasVariants,
  ratedPressure,
  VARIANTS,
} from "../domain/materials";

export type Quality = "auto" | "high" | "low";
export type { ViewMode } from "../scene/look";
import type { ViewMode } from "../scene/look";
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
    ports: [{ ...catalog[4].ports[0], position: [.59, .25, 0] }],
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
    id: "valve-main",
    type: "valve",
    name: "Ball Valve",
    position: [-3.02, 3.35, 0],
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
    position: [-1.63, 3.35, 0],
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
    position: [-.13, 3.35, 0],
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
  /** Totals from the last solve; null before the first one. */
  hydraulics: HydraulicsSummary | null;
  projectId: string | null;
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
  rotate: (id: string, rotation: number) => void;
  setRotation3: (id: string, rotation: Vec3) => void;
  setMaterial: (id: string, material: string) => void;
  setVariant: (id: string, variantKey: string) => void;
  /** Exploded-view factor, 0 = assembled, 1 = fully exploded. */
  explode: number;
  setExplode: (k: number) => void;
  quality: Quality;
  /** What "auto" resolved to on this device. */
  resolvedQuality: "high" | "low";
  setQuality: (q: Quality) => void;
  setResolvedQuality: (q: "high" | "low") => void;
  /** What the scene shows: material finishes, the water, or a solved quantity. */
  view: ViewMode;
  setView: (view: ViewMode) => void;
  /** The part under the pointer, for the results tooltip. */
  hovered: string | null;
  setHovered: (id: string | null) => void;
  perf: PerfStats;
  setPerf: (p: PerfStats) => void;
  setFluid: (id: string, fluid: string) => void;
  setAgeDays: (id: string, ageDays: number) => void;
  align: () => void;
  connect: (a: string, b: string) => void;
  disconnect: (a: string, b: string) => void;
  setConnectionMode: (enabled: boolean) => void;
  connectionMode: boolean;
  remove: (id: string) => void;
  /** After a drag: if a free port sits within reach of another free port, close the gap and join them. */
  magnet: (id: string) => void;
  /** Fit an end cap on every open port; returns how many were capped. */
  capOpenPorts: () => number;
  /** A copy of a part, offset beside it, selected. */
  duplicate: (id: string) => void;
  clipboard: ComponentEntity | null;
  copy: (id: string) => void;
  paste: () => void;
  setPressure: (p: number) => void;
  refreshSimulation: () => Promise<void>;
  runSimulation: () => Promise<void>;
  stopSimulation: () => void;
  reset: () => Promise<void>;
  toggleValve: (id: string) => void;
  /** Set when a save was refused because someone else changed the part first (HTTP 412). */
  conflict: EditConflict | null;
  /** Keep the stored version, or save mine on top of it. */
  resolveConflict: (choice: "theirs" | "mine") => void;
  /** "live" once the socket has replayed what it missed; "reconnecting" while it is down. */
  feed: "live" | "reconnecting" | "offline";
  /** My own edits, newest last; undo walks back through them. */
  past: HistoryEntry[];
  future: HistoryEntry[];
  undo: () => void;
  redo: () => void;
};
export type EditConflict = {
  current: ComponentEntity;
  mine: ComponentEntity;
  by: string;
  at: number;
};
const readyDiagnostic: Diagnostic = {
  rootCause: null,
  secondaryEffects: [],
  message: "Ready to simulate.",
  recommendation: "",
};
const syncError = (set: (partial: Partial<Store>) => void, error: unknown) => {
  if (error instanceof ConflictError) {
    // Not a failure of the service: someone else saved first. Ask the user.
    set({
      conflict: {
        current: error.current,
        mine: error.mine,
        by: error.current.origin?.name || "Another visitor",
        at: Date.now(),
      },
    });
    return;
  }
  set({
    apiStatus: "error",
    apiError: error instanceof Error
      ? error.message
      : "Unable to reach PipeLab API",
  });
};
/** Keep live simulation readings when a stored copy of a part replaces ours. */
const withReadings = (incoming: ComponentEntity, local?: ComponentEntity) =>
  local
    ? {
      ...incoming,
      pressure: local.pressure,
      flow: local.flow,
      status: local.status,
      health: local.health,
      lifeDays: local.lifeDays,
    }
    : incoming;
export const useStore = create<Store>((set, get) => ({
  past: [],
  future: [],
  clipboard: null,
  undo: () => travel("undo"),
  redo: () => travel("redo"),
  components: initial,
  connections: initialConnections,
  selected: null,
  placing: null,
  placementRotation3: [0, 0, 0],
  pressure: 40,
  running: false,
  diagnostic: readyDiagnostic,
  leaks: [],
  hydraulics: null,
  projectId: null,
  apiStatus: "connecting",
  apiError: null,
  connectionMode: false,
  explode: 0,
  quality: (localStorage.getItem("pipelab.quality") as Quality | null) ?? "auto",
  resolvedQuality: "high",
  view: (localStorage.getItem("pipelab.view") as ViewMode | null) ?? "material",
  hovered: null,
  perf: { fps: 0, calls: 0, triangles: 0, dpr: 1 },
  customAssets: [],
  activeCustom: null,
  conflict: null,
  feed: "offline",
  resolveConflict: (choice) => {
    const conflict = get().conflict;
    if (!conflict) return;
    set({ conflict: null });
    const local = get().components.find((c) => c.id === conflict.current.id);
    if (choice === "theirs") {
      set({
        components: get().components.map((c) =>
          c.id === conflict.current.id ? withReadings(conflict.current, local) : c
        ),
      });
      return;
    }
    // Re-apply my edit on top of the revision I have now seen.
    const mine = { ...conflict.mine, revision: conflict.current.revision };
    set({
      components: get().components.map((c) =>
        c.id === mine.id ? withReadings(mine, local) : c
      ),
    });
    const projectId = get().projectId;
    if (projectId) {
      void projectApi.updateComponent(projectId, mine).catch((error) =>
        syncError(set, error)
      );
    }
  },
  initialize: async () => {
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
      const applyProject = async () => {
        try {
          const current = await projectApi.getProject(project.id);
          set({
            ...projectApi.fromProject(current),
            projectId: current.id,
            apiStatus: "connected",
            apiError: null,
          });
        } catch (error) {
          syncError(set, error);
        }
      };
      set({
        ...projectApi.fromProject(hydrated),
        projectId: hydrated.id,
        apiStatus: "connected",
        apiError: null,
      });
      projectApi.subscribe(project.id, projectApi.seqOf(hydrated), {
        onOpen: () => usePresence.getState().join(project.id),
        onStatus: (feed) =>
          set(
            feed === "live"
              ? { feed, apiStatus: "connected", apiError: null }
              : {
                feed,
                apiStatus: "connecting",
                apiError: "Reconnecting. Changes made meanwhile will be replayed.",
              },
          ),
        onEvent: (event) => {
          if (event.type === "presence" || event.type === "presence_leave") {
            usePresence.getState().receive(event);
            return;
          }
          const own = event.origin?.client_id === clientId();
          usePresence.getState().record(
            event.type.replace(/_/g, " "),
            own ? "you" : event.origin?.name || "service",
          );
          // Apply component payloads in place instead of re-fetching the whole
          // project (paper E4: 6.3 ms vs 132.8 ms median at 50 clients).
          if (
            (event.type === "component_updated" ||
              event.type === "component_added") && event.payload
          ) {
            const incoming = projectApi.fromComponent(
              event.payload as unknown as Parameters<typeof projectApi.fromComponent>[0],
            );
            const current = get().components;
            const local = current.find((c) => c.id === incoming.id);
            // Every write of mine is applied locally first, so an echo of
            // mine for a part I no longer hold is stale: I removed it since
            // (for instance, redo right after undo). Its removal event follows.
            if (own && !local) return;
            set({
              components: local
                ? current.map((c) =>
                  c.id !== incoming.id
                    ? c
                    // Our own echo: local state is already ahead (a drag may
                    // have moved on), so only take the new revision.
                    : own
                    ? { ...c, revision: incoming.revision, origin: incoming.origin }
                    : withReadings(incoming, c)
                )
                : [...current, incoming],
            });
            return;
          }
          if (event.type === "component_removed" && event.payload) {
            const removed = String(
              (event.payload as unknown as { component_id?: string }).component_id,
            );
            set({
              components: get().components.filter((c) => c.id !== removed),
              connections: get().connections.filter((c) =>
                c.fromComponent !== removed && c.toComponent !== removed
              ),
              selected: get().selected === removed ? null : get().selected,
            });
            return;
          }
          if (event.type === "simulation_completed" && event.payload) {
            const result = projectApi.fromSimulation(event.payload);
            set({
              components: result.components,
              diagnostic: result.diagnostic,
              leaks: result.leaks,
              hydraulics: result.hydraulics,
              running: get().running,
            });
            return;
          }
          if (event.type === "project_reset" && event.payload) {
            set({
              ...projectApi.fromProject(
                event.payload as unknown as Parameters<typeof projectApi.fromProject>[0],
              ),
              selected: null,
              conflict: null,
            });
            return;
          }
          // Joints apply in place too: a re-fetch could overwrite local
          // edits whose writes are still in flight.
          if (event.type === "connection_created" && event.payload) {
            const edge = projectApi.fromConnection(
              event.payload as unknown as Parameters<typeof projectApi.fromConnection>[0],
            );
            const parts = new Set(get().components.map((c) => c.id));
            if (!parts.has(edge.fromComponent) || !parts.has(edge.toComponent)) return;
            set({
              connections: [...get().connections.filter((c) => c.id !== edge.id), edge],
            });
            return;
          }
          if (event.type === "connection_removed" && event.payload) {
            const removed = String(
              (event.payload as unknown as { connection_id?: string }).connection_id,
            );
            set({ connections: get().connections.filter((c) => c.id !== removed) });
            return;
          }
          if (event.type === "project_updated" && event.payload) {
            const { source_pressure } = event.payload as unknown as { source_pressure?: number };
            if (typeof source_pressure === "number") set({ pressure: source_pressure });
            return;
          }
          void applyProject();
        },
      });
    } catch (error) {
      syncError(set, error);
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
    const def = catalog.find((c) => c.type === type)!;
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
    const component: ComponentEntity = {
      id: id(),
      type,
      name: custom?.name ?? def.name,
      position: snap.position,
      rotation: snap.rotation3[1],
      rotation3: snap.rotation3,
      material: custom?.material ?? String(def.properties.material),
      diameter: Number(def.properties.diameter ?? .25),
      length: Number(def.properties.length ?? 1),
      maxPressure: custom?.maxPressure ?? Number(def.properties.maxPressure),
      pressureLoss: defaultPressureLoss(type),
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
      void projectApi.addComponent(projectId, component).then(() =>
        Promise.all([
          result.removed
            ? projectApi.deleteConnection(projectId, result.removed.id)
            : undefined,
          ...result.added.map((edge) =>
            projectApi.addConnection(projectId, edge)
          ),
          ...result.moved.map((c) => projectApi.updateComponent(projectId, c)),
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
      void projectApi.updateComponent(get().projectId!, updated).then(() => {
        if (wasRunning) {
          void get().runSimulation();
        }
      }).catch((error) => syncError(set, error));
    }
  },
  rotate: (componentId, rotation) => {
    const component = get().components.find((c) => c.id === componentId);
    if (!component) return;
    const updated = { ...component, rotation };
    set((s) => ({
      components: s.components.map((c) => c.id === componentId ? updated : c),
    }));
    if (get().projectId) {
      void projectApi.updateComponent(get().projectId!, updated).catch(
        (error) => syncError(set, error),
      );
    }
  },
  setRotation3: (componentId, rotation3) => {
    const component = get().components.find((c) => c.id === componentId);
    if (!component) return;
    const updated = { ...component, rotation3 };
    set((s) => ({
      components: s.components.map((c) => c.id === componentId ? updated : c),
    }));
    if (get().projectId) {
      void projectApi.updateComponent(get().projectId!, updated).catch(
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
      void projectApi.updateComponent(projectId, updated).then(() =>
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
      void projectApi.updateComponent(projectId, updated).then(() =>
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
  setView: (view) => {
    localStorage.setItem("pipelab.view", view);
    set({ view });
  },
  setHovered: (hovered) => {
    if (get().hovered !== hovered) set({ hovered });
  },
  setPerf: (perf) => set({ perf }),
  setFluid: (componentId, fluid) => {
    const component = get().components.find((c) => c.id === componentId);
    if (!component) return;
    const updated = { ...component, fluid };
    set((s) => ({
      components: s.components.map((c) => c.id === componentId ? updated : c),
    }));
    const projectId = get().projectId;
    if (projectId) {
      void projectApi.updateComponent(projectId, updated).then(() =>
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
      void projectApi.updateComponent(projectId, updated).then(() =>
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
          ...repair.removed.map((edge) => projectApi.deleteConnection(projectId, edge.id)),
          ...repair.added.map((edge) => projectApi.addConnection(projectId, edge)),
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
            projectApi.updateComponent(projectId, moved),
            ...selectedEdges.map((edge) =>
              projectApi.deleteConnection(projectId, edge.id)
            ),
            result.removed
              ? projectApi.deleteConnection(projectId, result.removed.id)
              : undefined,
            ...result.added.map((edge) =>
              projectApi.addConnection(projectId, edge)
            ),
            ...result.moved.map((c) => projectApi.updateComponent(projectId, c)),
          ]).catch((error) => syncError(set, error));
        }
        return;
      }
    }
    const byId = new Map(next.map((c) => [c.id, c]));
    const adjacency = new Map(
      next.map((c) => [c.id, [] as typeof state.connections]),
    );
    state.connections.forEach((edge) => {
      adjacency.get(edge.fromComponent)?.push(edge);
      adjacency.get(edge.toComponent)?.push(edge);
    });
    const root = next.find((c) => c.type === "tank") ?? next[0];
    const visited = new Set([root.id]);
    const queue = [root.id];
    const worldPort = (component: ComponentEntity, portId: string) => {
      const port = component.ports.find((p) => p.id === portId);
      if (!port) return null;
      const rotation = component.rotation3 ?? [0, component.rotation, 0];
      const local = new THREE.Vector3(...port.position).applyEuler(
        new THREE.Euler(...rotation),
      );
      return new THREE.Vector3(...component.position).add(local);
    };
    while (queue.length) {
      const currentId = queue.shift()!;
      const current = byId.get(currentId)!;
      (adjacency.get(currentId) ?? []).forEach((edge) => {
        const currentIsFrom = edge.fromComponent === currentId;
        const neighborId = currentIsFrom
          ? edge.toComponent
          : edge.fromComponent;
        if (visited.has(neighborId)) return;
        const neighbor = byId.get(neighborId);
        if (!neighbor) return;
        const currentPort = worldPort(
          current,
          currentIsFrom ? edge.fromPort : edge.toPort,
        );
        const neighborPortId = currentIsFrom ? edge.toPort : edge.fromPort;
        const neighborPort = neighbor.ports.find((p) =>
          p.id === neighborPortId
        );
        if (currentPort && neighborPort) {
          const rotation = neighbor.rotation3 ?? [0, neighbor.rotation, 0];
          const local = new THREE.Vector3(...neighborPort.position).applyEuler(
            new THREE.Euler(...rotation),
          );
          const position = currentPort.clone().sub(local);
          neighbor.position = [position.x, position.y, position.z];
        }
        visited.add(neighborId);
        queue.push(neighborId);
      });
    }
    set({ components: next });
    if (state.projectId) {
      void Promise.all(
        next.map((c) => projectApi.updateComponent(state.projectId!, c)),
      ).catch((error) => syncError(set, error));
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
          projectApi.deleteConnection(projectId, choice.edge.id),
          projectApi.addConnection(projectId, a),
          projectApi.addConnection(projectId, b),
          ...changed.map((c) => projectApi.updateComponent(projectId, c)),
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
    if (moveRight) {
      const position = worldPort(left, best.leftPort).sub(
        new THREE.Vector3(...best.rightPort.position).applyEuler(
          new THREE.Euler(...(right.rotation3 ?? [0, right.rotation, 0])),
        ),
      );
      moved = { ...right, position: [position.x, position.y, position.z] };
    } else if (moveLeft) {
      const position = worldPort(right, best.rightPort).sub(
        new THREE.Vector3(...best.leftPort.position).applyEuler(
          new THREE.Euler(...(left.rotation3 ?? [0, left.rotation, 0])),
        ),
      );
      moved = { ...left, position: [position.x, position.y, position.z] };
    }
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
        projectApi.addConnection(state.projectId, connection),
        moved ? projectApi.updateComponent(state.projectId, moved) : undefined,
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
      void projectApi.deleteConnection(state.projectId, connection.id).catch(
        (error) => syncError(set, error),
      );
    }
  },
  magnet: (componentId) => {
    const state = get();
    const part = state.components.find((c) => c.id === componentId);
    if (!part) return;
    const used = new Set(state.connections.flatMap((c) => [
      `${c.fromComponent}|${c.fromPort}`,
      `${c.toComponent}|${c.toPort}`,
    ]));
    const free = (c: ComponentEntity) =>
      c.ports.filter((p) => isConnectablePort(c.type, p.id) && !used.has(`${c.id}|${p.id}`));
    let best: { mine: string; other: ComponentEntity; port: string; gap: THREE.Vector3; d: number } | null = null;
    for (const mine of free(part)) {
      const at = portWorld(part, mine);
      for (const other of state.components) {
        if (other.id === part.id) continue;
        for (const port of free(other)) {
          const target = portWorld(other, port);
          const d = at.distanceTo(target);
          // Within reach but not already joined by geometry alone.
          if (d <= .6 && (!best || d < best.d)) {
            best = { mine: mine.id, other, port: port.id, gap: target.clone().sub(at), d };
          }
        }
      }
    }
    if (!best) return;
    const position: Vec3 = [
      part.position[0] + best.gap.x,
      part.position[1] + best.gap.y,
      part.position[2] + best.gap.z,
    ];
    const moved = { ...part, position };
    const edge: Connection = {
      id: id(),
      fromComponent: best.other.id,
      fromPort: best.port,
      toComponent: part.id,
      toPort: best.mine,
    };
    set({
      components: state.components.map((c) => c.id === part.id ? moved : c),
      connections: [...state.connections, edge],
    });
    const projectId = state.projectId;
    if (projectId) {
      void projectApi.updateComponent(projectId, moved)
        .then(() => projectApi.addConnection(projectId, edge))
        .then(() => {
          if (get().running) void get().runSimulation();
        })
        .catch((error) => syncError(set, error));
    }
  },
  capOpenPorts: () => {
    const state = get();
    const def = catalog.find((c) => c.type === "cap");
    if (!def) return 0;
    const used = new Set(state.connections.flatMap((c) => [
      `${c.fromComponent}|${c.fromPort}`,
      `${c.toComponent}|${c.toPort}`,
    ]));
    const caps: ComponentEntity[] = [];
    const edges: Connection[] = [];
    const reach = Math.abs(def.ports[0].position[0]);
    for (const c of state.components) {
      if (c.type === "cap" || c.type === "pressure-gauge") continue;
      for (const port of c.ports) {
        if (!isConnectablePort(c.type, port.id) || used.has(`${c.id}|${port.id}`)) continue;
        const at = portWorld(c, port);
        const out = portDirection(c.type, port).applyEuler(
          new THREE.Euler(...(c.rotation3 ?? [0, c.rotation, 0])),
        ).normalize();
        // The cap's port faces -x, so turn its +x to point out of the open port.
        const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), out);
        const e = new THREE.Euler().setFromQuaternion(q);
        const centre = at.clone().add(out.clone().multiplyScalar(reach));
        const cap: ComponentEntity = {
          id: id(),
          type: "cap",
          name: def.name,
          position: [centre.x, centre.y, centre.z],
          rotation: e.y,
          rotation3: [e.x, e.y, e.z],
          material: c.material,
          diameter: c.diameter,
          length: .24,
          maxPressure: Number(def.properties.maxPressure),
          pressureLoss: 0,
          flowResistance: 1,
          open: true,
          opening: 1,
          ports: def.ports,
          status: "normal",
          pressure: 0,
          flow: 0,
          fluid: c.fluid,
          ageDays: 0,
        };
        caps.push(cap);
        edges.push({ id: id(), fromComponent: c.id, fromPort: port.id, toComponent: cap.id, toPort: def.ports[0].id });
      }
    }
    if (!caps.length) return 0;
    set({ components: [...state.components, ...caps], connections: [...state.connections, ...edges] });
    const projectId = state.projectId;
    if (projectId) {
      void caps.reduce(
        (chain, cap, i) => chain.then(() => projectApi.addComponent(projectId, cap)).then(() => projectApi.addConnection(projectId, edges[i])),
        Promise.resolve() as Promise<unknown>,
      ).then(() => {
        if (get().running) void get().runSimulation();
      }).catch((error) => syncError(set, error));
    }
    return caps.length;
  },
  duplicate: (componentId) => {
    const source = get().components.find((c) => c.id === componentId);
    if (source) placeCopy(source);
  },
  copy: (componentId) => {
    const source = get().components.find((c) => c.id === componentId);
    if (source) set({ clipboard: source });
  },
  paste: () => {
    const source = get().clipboard;
    if (!source) return;
    // The next paste lands beside this one.
    set({ clipboard: placeCopy(source) });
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
      void projectApi.deleteComponent(get().projectId!, componentId).catch(
        (error) => syncError(set, error),
      );
    }
  },
  setPressure: (pressure) => {
    const wasRunning = get().running;
    set({
      pressure,
      ...(wasRunning ? { leaks: [], diagnostic: readyDiagnostic } : {}),
    });
    if (get().projectId) {
      void projectApi.updatePressure(get().projectId!, pressure).then(() => {
        if (wasRunning) {
          void get().runSimulation();
        }
      }).catch((error) => syncError(set, error));
    }
  },
  refreshSimulation: async () => {
    const projectId = get().projectId;
    if (!projectId) return;
    try {
      const result = await projectApi.simulate(projectId, get().pressure);
      set({
        ...result,
        running: get().running,
        apiStatus: "connected",
        apiError: null,
      });
    } catch (error) {
      syncError(set, error);
    }
  },
  runSimulation: async () => {
    const projectId = get().projectId;
    if (!projectId) {
      set({
        apiStatus: "error",
        apiError: "The project has not been loaded from the API.",
      });
      return;
    }
    try {
      const result = await projectApi.simulate(projectId, get().pressure);
      set({ ...result, running: true, apiStatus: "connected", apiError: null });
    } catch (error) {
      syncError(set, error);
    }
  },
  stopSimulation: () =>
    set({ running: false, leaks: [], diagnostic: readyDiagnostic }),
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
      void projectApi.updateComponent(get().projectId!, updated).then(() => {
        if (wasRunning) {
          void get().runSimulation();
        }
      }).catch((error) => syncError(set, error));
    }
  },
}));

/** Add a copy of a part beside it (clear of its ports, so it does not join by accident) and select it. */
function placeCopy(source: ComponentEntity) {
  const copy: ComponentEntity = {
    ...source,
    id: id(),
    position: [source.position[0], source.position[1], source.position[2] + 1.4],
    revision: undefined,
    origin: undefined,
    status: "normal",
    pressure: 0,
    flow: 0,
  };
  const { components, projectId } = useStore.getState();
  useStore.setState({ components: [...components, copy], selected: copy.id });
  if (projectId) {
    void projectApi.addComponent(projectId, copy).catch((error) => syncError(useStore.setState, error));
  }
  return copy;
}

// ---------- Undo and redo ----------
// Each edit below is wrapped: the model is diffed before and after, and the
// difference is what undo reverses (see history.ts). Peers' edits arrive as
// events, not through these actions, so they never enter my history.
const RECORDED = {
  place: "Add part",
  move: "Move",
  rotate: "Rotate",
  setRotation3: "Rotate",
  setMaterial: "Change material",
  setVariant: "Change size",
  setFluid: "Change fluid",
  setAgeDays: "Change age",
  align: "Align",
  connect: "Join",
  disconnect: "Disconnect",
  remove: "Remove part",
  toggleValve: "Open or close",
  magnet: "Snap to port",
  capOpenPorts: "Cap open ports",
  duplicate: "Duplicate",
  paste: "Paste",
} as const satisfies Partial<Record<keyof Store, string>>;
const HISTORY_LIMIT = 100;
let replaying = false;

const snapshot = () => {
  const { components, connections } = useStore.getState();
  return { components, connections };
};

for (const [name, label] of Object.entries(RECORDED) as [keyof typeof RECORDED, string][]) {
  const original = useStore.getState()[name] as (...args: unknown[]) => unknown;
  useStore.setState({
    [name]: (...args: unknown[]) => {
      if (replaying) return original(...args);
      const before = snapshot();
      const result = original(...args);
      const entry = diff(label, before, snapshot());
      if (!entry) return result;
      const past = useStore.getState().past;
      const merged = coalesce(past[past.length - 1], entry);
      useStore.setState({
        past: merged ? [...past.slice(0, -1), merged] : [...past, entry].slice(-HISTORY_LIMIT),
        future: [],
      });
      return result;
    },
  } as Partial<Store>);
}

function apply(steps: Step[]) {
  const state = useStore.getState();
  const projectId = state.projectId;
  let components = state.components;
  let connections = state.connections;
  const writes: (() => Promise<unknown>)[] = [];
  for (const step of steps) {
    if (step.kind === "break") {
      connections = connections.filter((c) => c.id !== step.connection.id);
      writes.push(() => projectApi.deleteConnection(projectId!, step.connection.id));
    } else if (step.kind === "delete") {
      components = components.filter((c) => c.id !== step.id);
      connections = connections.filter((c) => c.fromComponent !== step.id && c.toComponent !== step.id);
      writes.push(() => projectApi.deleteComponent(projectId!, step.id));
    } else if (step.kind === "add") {
      components = [...components.filter((c) => c.id !== step.part.id), step.part];
      writes.push(() => projectApi.addComponent(projectId!, step.part));
    } else if (step.kind === "update") {
      components = components.map((c) => c.id === step.part.id ? step.part : c);
      writes.push(() => projectApi.updateComponent(projectId!, step.part));
    } else if (step.kind === "join") {
      connections = [...connections, step.connection];
      writes.push(() => projectApi.addConnection(projectId!, step.connection));
    } else {
      // A peer changed what my edit touched: let the person decide.
      useStore.setState({
        conflict: {
          current: step.current,
          mine: step.mine,
          by: step.current.origin?.name ?? "Another visitor",
          at: Date.now(),
        },
      });
    }
  }
  useStore.setState({
    components,
    connections,
    selected: components.some((c) => c.id === state.selected) ? state.selected : null,
  });
  if (!projectId) return;
  // In order: a part must exist before a joint can name it.
  void writes.reduce((chain, write) => chain.then(write), Promise.resolve() as Promise<unknown>)
    .then(() => {
      if (useStore.getState().running) void useStore.getState().runSimulation();
    })
    .catch((error) => syncError(useStore.setState, error));
}

function travel(direction: "undo" | "redo") {
  const { past, future } = useStore.getState();
  const from = direction === "undo" ? past : future;
  const entry = from[from.length - 1];
  if (!entry) return;
  replaying = true;
  try {
    apply(plan(entry, direction, snapshot()));
  } finally {
    replaying = false;
  }
  useStore.setState(direction === "undo"
    ? { past: past.slice(0, -1), future: [...future, entry] }
    : { future: future.slice(0, -1), past: [...past, entry] });
}

// Dev builds expose the store so end-to-end scripts can drive it without
// clicking through the 3D canvas. Production builds strip this block.
if (import.meta.env.DEV && typeof window !== "undefined") {
  (window as unknown as { __pipelab?: typeof useStore }).__pipelab = useStore;
}
