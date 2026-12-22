import type { ComponentEntity, Connection } from '../domain/types';
import type { Diagnostic } from '../domain/simulation';

const defaultApiUrl = typeof window === 'undefined'
  ? 'http://localhost:8000'
  : `${window.location.protocol}//${window.location.hostname}:8000`;
const baseUrl = (import.meta.env.VITE_API_URL ?? defaultApiUrl).replace(/\/$/, '');
/** The service as this browser reaches it; devices on the Wi-Fi may need another address. */
export const apiBaseUrl = baseUrl;
const socketUrl = baseUrl.replace(/^http/, 'ws');
let socket: WebSocket | null = null;
let closeSubscription: (() => void) | null = null;
const seedsInProgress = new Map<string, Promise<void>>();

type ApiComponent = Omit<ComponentEntity, 'maxPressure' | 'pressureLoss' | 'flowResistance' | 'pressure' | 'flow' | 'status'> & {
  max_pressure: number; pressure_loss: number; flow_resistance: number;
  pressure?: number; flow?: number; status?: ComponentEntity['status'];
  properties?: Record<string, unknown>;
};
type ApiConnection = { id: string; from_component: string; from_port: string; to_component: string; to_port: string };
type ApiProject = { id: string; name: string; source_pressure: number; seq?: number; components: ApiComponent[]; connections: ApiConnection[] };
type ApiDiagnostic = { root_cause: ApiComponent | null; secondary_effects: ApiComponent[]; message: string; recommendation: string };
/** Network totals from the solver. Flows in L/min. */
export type HydraulicsSummary = {
  solver: 'epanet' | 'gas' | 'heuristic'; source_flow?: number; discharge_flow?: number;
  mass_balance_residual?: number; junctions?: number; links?: number;
  /** What the network carries; gas flows are standard L/min (15 C, 1 atm). */
  fluid?: string; phase?: 'liquid' | 'gas';
};
type ApiSimulation = { components: ApiComponent[]; diagnostic: ApiDiagnostic; leaks?: SimulatedLeak[]; hydraulics?: HydraulicsSummary };
/** Fluid leaving the network. flow is L/min (standard L/min for gas), mass_flow kg/h;
 *  jet_speed (m/s) is Torricelli's sqrt(2gh) for liquids, sonic or the jet's speed for gas. */
export type SimulatedLeak = {
  component_id: string; port_id: string; position: [number, number, number]; pressure: number;
  kind?: 'leak' | 'outlet' | 'break'; flow?: number; jet_speed?: number; severity?: number; mass_flow?: number;
};
/** Who made a change: sent as X-Client-* headers, echoed in every event and part. */
export type Origin = { client_id?: string; kind?: 'web' | 'unity' | 'sensor' | 'script'; name?: string };
/** Envelope v2: seq is the per-project order; presence events carry seq null. */
export type ApiEvent = {
  version?: number; type: string; project_id?: string; seq?: number | null; origin?: Origin; ts?: number;
  payload?: ApiSimulation;
};

let identity = { id: 'anonymous', name: '' };
/** Identify this browser on every write, so peers see who changed what. */
export function setClientIdentity(id: string, name: string) { identity = { id, name }; }
export const clientId = () => identity.id;
const identityHeaders = (): Record<string, string> => ({
  'X-Client-Id': identity.id,
  'X-Client-Kind': 'web',
  // Header values must be Latin-1; the API decodes this.
  'X-Client-Name': encodeURIComponent(identity.name),
});

export class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly detail?: unknown) { super(message); }
}
/** A write was made from an older copy of the part than the one stored (HTTP 412). */
export class ConflictError extends ApiError {
  constructor(readonly current: ComponentEntity, readonly mine: ComponentEntity) {
    super(412, `${current.name} changed since you last read it.`);
  }
}

const fromApi = (component: ApiComponent): ComponentEntity => ({
  // Stored properties first, so fresh top-level values (e.g. simulated health) win.
  ...(component.properties ?? {}),
  ...component,
  maxPressure: component.max_pressure,
  pressureLoss: component.pressure_loss,
  flowResistance: component.flow_resistance,
  pressure: Number(component.pressure ?? 0),
  flow: Number(component.flow ?? 0),
  status: component.status ?? 'normal',
});
const fromApiDiagnostic = (diagnostic: ApiDiagnostic): Diagnostic => ({
  rootCause: diagnostic.root_cause ? fromApi(diagnostic.root_cause) : null,
  secondaryEffects: (diagnostic.secondary_effects ?? []).map(fromApi),
  message: diagnostic.message,
  recommendation: diagnostic.recommendation,
});
const fromApiSimulation = (result: ApiSimulation) => ({
  components: result.components.map(fromApi),
  diagnostic: fromApiDiagnostic(result.diagnostic),
  leaks: result.leaks ?? [],
  hydraulics: result.hydraulics ?? null,
});
const fromApiConnection = (connection: ApiConnection): Connection => ({
  id: connection.id,
  fromComponent: connection.from_component,
  fromPort: connection.from_port,
  toComponent: connection.to_component,
  toPort: connection.to_port,
});
const toApiConnection = (connection: Connection) => ({
  id: connection.id,
  from_component: connection.fromComponent,
  from_port: connection.fromPort,
  to_component: connection.toComponent,
  to_port: connection.toPort,
});
const toApi = (component: ComponentEntity) => ({
  ...component,
  // health and lifeDays are simulation outputs; persisting them would let stale values shadow new results.
  properties: { rotation3: component.rotation3, fluid: component.fluid, ageDays: component.ageDays, customAssetId: component.customAssetId },
  max_pressure: component.maxPressure,
  pressure_loss: component.pressureLoss,
  flow_resistance: component.flowResistance,
});

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...identityHeaders(), ...(init?.headers ?? {}) },
    });
  } catch {
    throw new Error(`Can't reach the PipeLab API at ${baseUrl}. Start it with docker compose up (see README).`);
  }
  if (!response.ok) {
    const text = await response.text();
    let detail: unknown = text;
    try { detail = (JSON.parse(text) as { detail?: unknown }).detail; } catch { /* plain text */ }
    throw new ApiError(response.status, `API ${response.status}: ${typeof detail === 'string' ? detail : text}`, detail);
  }
  return response.json() as Promise<T>;
}

// ---- conditional writes ------------------------------------------------------
// Writes to one part run one at a time. Each carries If-Match with the revision
// the edit was made from. When an earlier write of ours moved the part from r to
// r+1, a later edit made from r is ours too, so it is sent against r+1: only a
// change by someone else can cause a 412.
const writeQueues = new Map<string, Promise<unknown>>();
const ownRevisions = new Map<string, Map<number, number>>();

function enqueue<T>(key: string, job: () => Promise<T>): Promise<T> {
  const next = (writeQueues.get(key) ?? Promise.resolve()).catch(() => undefined).then(job);
  writeQueues.set(key, next);
  void next.catch(() => undefined).finally(() => { if (writeQueues.get(key) === next) writeQueues.delete(key); });
  return next;
}

function latestOwnRevision(componentId: string, revision: number) {
  const chain = ownRevisions.get(componentId);
  let current = revision;
  for (let hops = 0; chain?.has(current) && hops < 10_000; hops += 1) current = chain.get(current)!;
  return current;
}

function rememberOwnWrite(componentId: string, from: number, to: number) {
  const chain = ownRevisions.get(componentId) ?? new Map<number, number>();
  chain.set(from, to);
  ownRevisions.set(componentId, chain);
}

export const writeConflicts = { latestOwnRevision, rememberOwnWrite, reset: () => ownRevisions.clear() };

async function putComponent(projectId: string, component: ComponentEntity): Promise<ComponentEntity> {
  return enqueue(component.id, async () => {
    const base = component.revision == null ? null : latestOwnRevision(component.id, component.revision);
    try {
      const saved = await request<ApiComponent>(`/projects/${projectId}/components/${component.id}`, {
        method: 'PUT',
        body: JSON.stringify(toApi(component)),
        headers: base == null ? {} : { 'If-Match': `"${base}"` },
      });
      if (base != null && saved.revision != null) rememberOwnWrite(component.id, base, saved.revision);
      return fromApi(saved);
    } catch (error) {
      const current = (error instanceof ApiError && error.status === 412)
        ? (error.detail as { current?: ApiComponent } | undefined)?.current : undefined;
      if (current) throw new ConflictError(fromApi(current), component);
      throw error;
    }
  });
}

export const projectApi = {
  getProject(projectId: string) { return request<ApiProject>(`/projects/${projectId}`); },
  async getOrCreateProject(): Promise<ApiProject> {
    const projects = await request<Array<{ id: string }>>('/projects');
    if (projects.length) return request<ApiProject>(`/projects/${projects[0].id}`);
    return request<ApiProject>('/projects', { method: 'POST', body: JSON.stringify({ name: 'Untitled system' }) });
  },
  seed(projectId: string, components: ComponentEntity[], connections: Connection[]) {
    const inProgress = seedsInProgress.get(projectId);
    if (inProgress) return inProgress;

    const task = (async () => {
      // Component IDs are globally unique in the current database schema, so
      // namespace the starter IDs by project before persisting them.
      const componentIds = new Map(components.map(component => [
        component.id,
        `${projectId}:${component.id}`,
      ]));
      await Promise.all(components.map(component => request(`/projects/${projectId}/components`, {
        method: 'POST',
        body: JSON.stringify(toApi({ ...component, id: componentIds.get(component.id)! })),
      })));
      await Promise.all(connections.map(connection => request(`/projects/${projectId}/connections`, {
        method: 'POST',
        body: JSON.stringify(toApiConnection({
          ...connection,
          id: `${projectId}:${connection.id}`,
          fromComponent: componentIds.get(connection.fromComponent) ?? connection.fromComponent,
          toComponent: componentIds.get(connection.toComponent) ?? connection.toComponent,
        })),
      })));
    })().finally(() => seedsInProgress.delete(projectId));
    seedsInProgress.set(projectId, task);
    return task;
  },
  async simulate(projectId: string, pressure: number) {
    return fromApiSimulation(await request<ApiSimulation>(`/projects/${projectId}/simulate`, { method: 'POST', body: JSON.stringify({ source_pressure: pressure }) }));
  },
  async reset(projectId: string) { return request<ApiProject>(`/projects/${projectId}/reset`, { method: 'POST' }); },
  async updatePressure(projectId: string, pressure: number) { return request(`/projects/${projectId}`, { method: 'PUT', body: JSON.stringify({ source_pressure: pressure }) }); },
  async addComponent(projectId: string, component: ComponentEntity) { return request(`/projects/${projectId}/components`, { method: 'POST', body: JSON.stringify(toApi(component)) }); },
  async addConnection(projectId: string, connection: Connection) { return request(`/projects/${projectId}/connections`, { method: 'POST', body: JSON.stringify(toApiConnection(connection)) }); },
  async deleteConnection(projectId: string, connectionId: string) { return request(`/projects/${projectId}/connections/${connectionId}`, { method: 'DELETE' }); },
  /** Save a part. Rejects with ConflictError when someone else changed it first. */
  async updateComponent(projectId: string, component: ComponentEntity) { return putComponent(projectId, component); },
  async deleteComponent(projectId: string, componentId: string) { return request(`/projects/${projectId}/components/${componentId}`, { method: 'DELETE' }); },
  /**
   * Follow a project's events in order. `since` is the seq the caller's snapshot
   * reflects. A dropped socket reconnects with ?since=<last seen seq>, and the
   * service replays the gap before going live, so no change is missed.
   */
  subscribe(projectId: string, since: number, handlers: {
    onEvent: (event: ApiEvent) => void;
    onStatus: (status: 'live' | 'reconnecting') => void;
    onOpen?: () => void;
  }) {
    closeSubscription?.();
    let lastSeq = since;
    let attempt = 0;
    let closed = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const open = () => {
      const current = new WebSocket(`${socketUrl}/ws/projects/${projectId}?since=${lastSeq}`);
      socket = current;
      current.onopen = () => { attempt = 0; handlers.onOpen?.(); };
      current.onmessage = (message) => {
        const event = JSON.parse(message.data) as ApiEvent;
        if (event.type === 'replay_complete') { handlers.onStatus('live'); return; }
        if (typeof event.seq === 'number') {
          if (event.seq <= lastSeq) return; // already applied
          if (event.seq > lastSeq + 1) {
            // A gap: some event never reached us. Reconnect and replay from lastSeq.
            current.close();
            return;
          }
          lastSeq = event.seq;
        }
        handlers.onEvent(event);
      };
      current.onclose = () => {
        if (closed || socket !== current) return;
        handlers.onStatus('reconnecting');
        attempt += 1;
        retry = setTimeout(open, Math.min(10_000, 500 * 2 ** Math.min(attempt, 5)));
      };
    };
    open();
    const close = () => { closed = true; clearTimeout(retry); socket?.close(); socket = null; };
    closeSubscription = close;
    return close;
  },
  /** Send a client event (presence); the service relays it to every subscriber without storing it. */
  send(projectId: string, type: string, payload: Record<string, unknown>) {
    if (socket?.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify({ version: 2, type, project_id: projectId, payload }));
    return true;
  },
  fromComponent(component: ApiComponent) { return fromApi(component); },
  fromConnection(connection: ApiConnection) { return fromApiConnection(connection); },
  fromSimulation(result: ApiSimulation) { return fromApiSimulation(result); },
  fromProject(project: ApiProject) { return { components: project.components.map(fromApi), connections: project.connections.map(fromApiConnection), pressure: project.source_pressure }; },
  seqOf(project: ApiProject) { return project.seq ?? 0; },
};
