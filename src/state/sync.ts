import { projectApi } from "../services/api";
import type { ApiProject } from "../services/api";
import type { ComponentEntity, Connection } from "../domain/types";

/**
 * Tracks local edits that the service has not confirmed yet.
 *
 * The service echoes every write to every client, including its author. While an
 * edit is unconfirmed, or the user is dragging a part, incoming state for that
 * item is ignored (it may be an older echo) and one re-read is requested once
 * the item is free again, so every client still converges on the stored state.
 */
const pending = new Map<string, number>();
const skipped = new Set<string>();
let interacting: string | null = null;
let version = 0;
let onReleased: () => void = () => {};

/** Key for the project's own fields (pressure, name). */
export const PROJECT_KEY = "#project";

export const isHeld = (key: string) =>
  key === interacting || (pending.get(key) ?? 0) > 0;
/** Record that remote state for a held item was ignored. */
export const markSkipped = (key: string) => skipped.add(key);
/** Changes whenever local or remote edits happen; detects stale re-reads. */
export const syncVersion = () => version;
export const bumpVersion = () => {
  version += 1;
};
export const setReleaseHandler = (handler: () => void) => {
  onReleased = handler;
};

const release = (key: string) => {
  if (!isHeld(key) && skipped.delete(key)) onReleased();
};

export function setInteraction(componentId: string | null) {
  if (componentId === interacting) return;
  const previous = interacting;
  interacting = componentId;
  if (previous) release(previous);
}

async function track<T>(key: string, write: () => Promise<T>): Promise<T> {
  version += 1;
  pending.set(key, (pending.get(key) ?? 0) + 1);
  try {
    return await write();
  } catch (error) {
    // The local value was rejected or lost: re-read the stored one.
    skipped.add(key);
    throw error;
  } finally {
    version += 1;
    const left = (pending.get(key) ?? 1) - 1;
    if (left > 0) pending.set(key, left);
    else pending.delete(key);
    release(key);
  }
}

/** Latest-wins writes: one request in flight per key, intermediate values are dropped. */
const queued = new Map<string, () => Promise<unknown>>();
const draining = new Map<string, Promise<void>>();
function latest(key: string, holdKey: string, write: () => Promise<unknown>) {
  queued.set(key, write);
  version += 1;
  const active = draining.get(key);
  if (active) return active;
  const task = track(holdKey, async () => {
    try {
      for (let next = queued.get(key); next; next = queued.get(key)) {
        queued.delete(key);
        await next();
      }
    } finally {
      queued.delete(key);
      draining.delete(key);
    }
  });
  draining.set(key, task);
  return task;
}

export const createComponent = (projectId: string, c: ComponentEntity) =>
  track(c.id, () => projectApi.addComponent(projectId, c));
export const saveComponent = (projectId: string, c: ComponentEntity) =>
  track(c.id, () => projectApi.updateComponent(projectId, c));
export const saveValve = (projectId: string, c: ComponentEntity) =>
  track(c.id, () => projectApi.setValve(projectId, c.id, c.open));
export const removeComponent = (projectId: string, componentId: string) =>
  track(componentId, () => projectApi.deleteComponent(projectId, componentId));
export const saveTransform = (projectId: string, c: ComponentEntity) =>
  latest(`transform:${c.id}`, c.id, () => projectApi.setTransform(projectId, c));
export const savePressure = (projectId: string, pressure: number) =>
  latest("pressure", PROJECT_KEY, () => projectApi.updatePressure(projectId, pressure));
export const createConnection = (projectId: string, edge: Connection) =>
  track(edge.id, () => projectApi.addConnection(projectId, edge));
export const removeConnection = (projectId: string, edgeId: string) =>
  track(edgeId, () => projectApi.deleteConnection(projectId, edgeId));

type NetworkState = {
  components: ComponentEntity[];
  connections: Connection[];
  pressure: number;
};

/** Merge one stored component into the list, keeping live simulation readings. */
export function mergeComponent(list: ComponentEntity[], incoming: ComponentEntity) {
  const known = list.find((c) => c.id === incoming.id);
  if (!known) return [...list, incoming];
  const merged = {
    ...incoming,
    pressure: known.pressure,
    flow: known.flow,
    status: known.status,
    health: known.health,
    lifeDays: known.lifeDays,
  };
  return list.map((c) => c === known ? merged : c);
}

/** Merge a full project read, leaving items with unconfirmed local edits alone. */
export function mergeProject(local: NetworkState, project: ApiProject) {
  const remote = projectApi.fromProject(project);
  const remoteIds = new Set(remote.components.map((c) => c.id));
  const remoteEdges = new Set(remote.connections.map((c) => c.id));
  const keep = <T extends { id: string }>(items: T[], find: (id: string) => T | undefined) =>
    items.flatMap((item) => {
      if (!isHeld(item.id)) return [item];
      skipped.add(item.id);
      const mine = find(item.id);
      return mine ? [mine] : [];
    });
  const components = keep(
    remote.components.map((c) => mergeComponent(local.components, c).find((m) => m.id === c.id)!),
    (key) => local.components.find((c) => c.id === key),
  );
  const connections = keep(
    remote.connections,
    (key) => local.connections.find((c) => c.id === key),
  );
  return {
    projectName: remote.projectName,
    pressure: isHeld(PROJECT_KEY) ? local.pressure : remote.pressure,
    components: [
      ...components,
      ...local.components.filter((c) => !remoteIds.has(c.id) && isHeld(c.id)),
    ],
    connections: [
      ...connections,
      ...local.connections.filter((c) => !remoteEdges.has(c.id) && isHeld(c.id)),
    ],
  };
}
