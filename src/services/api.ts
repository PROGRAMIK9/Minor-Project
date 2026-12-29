import type { ComponentEntity, Connection } from '../domain/types';
import type { Diagnostic } from '../domain/simulation';

const baseUrl = (import.meta.env.VITE_API_URL ?? `${window.location.protocol}//${window.location.hostname}:8000`).replace(/\/$/, '');
const socketUrl = baseUrl.replace(/^http/, 'ws');
let socket: WebSocket | null = null;
let unsubscribe: (() => void) | null = null;
const seedsInProgress = new Map<string, Promise<void>>();

export type ApiComponent = Omit<ComponentEntity, 'maxPressure' | 'pressureLoss' | 'flowResistance' | 'pressure' | 'flow' | 'status'> & {
  max_pressure: number; pressure_loss: number; flow_resistance: number;
  pressure?: number; flow?: number; status?: ComponentEntity['status'];
  properties?: Record<string, unknown>;
};
export type ApiConnection = { id: string; from_component: string; from_port: string; to_component: string; to_port: string };
export type ApiProject = { id: string; name: string; source_pressure: number; components: ApiComponent[]; connections: ApiConnection[] };
export type ApiDiagnostic = { root_cause: ApiComponent | null; secondary_effects: ApiComponent[]; message: string; recommendation: string };
export type ApiSimulation = { components: ApiComponent[]; diagnostic: ApiDiagnostic; leaks?: SimulatedLeak[]; source_pressure?: number; preview?: boolean };
export type SimulatedLeak = { component_id: string; port_id: string; position: [number, number, number]; pressure: number; kind?: 'leak' | 'outlet' | 'break' };
export type ApiEvent = { version?: number; type: string; project_id?: string; payload?: unknown };

const fromApi = (component: ApiComponent): ComponentEntity => ({
  ...component,
  maxPressure: component.max_pressure,
  pressureLoss: component.pressure_loss,
  flowResistance: component.flow_resistance,
  pressure: Number(component.pressure ?? 0),
  flow: Number(component.flow ?? 0),
  status: component.status ?? 'normal',
  ...(component.properties ?? {}),
  // The saved properties can be older than the result they came with.
  burst: Boolean(component.burst),
});
/** Used for simulate responses and simulation_completed events alike. */
const fromApiSimulation = ({ components, diagnostic, leaks }: ApiSimulation) => ({
  components: components.map(fromApi),
  diagnostic: {
    rootCause: diagnostic?.root_cause ? fromApi(diagnostic.root_cause) : null,
    secondaryEffects: (diagnostic?.secondary_effects ?? []).map(fromApi),
    message: diagnostic?.message ?? '',
    recommendation: diagnostic?.recommendation ?? '',
  } satisfies Diagnostic,
  leaks: leaks ?? [],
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
  properties: { ...(component.burst ? { burst: true } : {}), rotation3: component.rotation3, fluid: component.fluid, ageDays: component.ageDays, health: component.health, lifeDays: component.lifeDays, customAssetId: component.customAssetId },
  max_pressure: component.maxPressure,
  pressure_loss: component.pressureLoss,
  flow_resistance: component.flowResistance,
});

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${baseUrl}${path}`, { headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) }, ...init });
  if (!response.ok) throw new Error(`API ${response.status}: ${await response.text()}`);
  return response.json() as Promise<T>;
}

export const projectApi = {
  getProject(projectId: string) { return request<ApiProject>(`/projects/${projectId}`); },
  async getOrCreateProject(): Promise<ApiProject> {
    const projects = await request<Array<{ id: string }>>('/projects');
    for (const project of projects) {
      const loaded = await request<ApiProject>(`/projects/${project.id}`);
      if (loaded.components.length) return loaded;
    }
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
  async simulate(projectId: string, pressure: number, preview = false) {
    const result = await request<ApiSimulation>(`/projects/${projectId}/simulate`, { method: 'POST', body: JSON.stringify({ source_pressure: pressure, preview }) });
    return fromApiSimulation(result);
  },
  async reset(projectId: string) { return request<ApiProject>(`/projects/${projectId}/reset`, { method: 'POST' }); },
  async updatePressure(projectId: string, pressure: number) { return request(`/projects/${projectId}`, { method: 'PUT', body: JSON.stringify({ source_pressure: pressure }) }); },
  async addComponent(projectId: string, component: ComponentEntity) { return request(`/projects/${projectId}/components`, { method: 'POST', body: JSON.stringify(toApi(component)) }); },
  async addConnection(projectId: string, connection: Connection) { return request(`/projects/${projectId}/connections`, { method: 'POST', body: JSON.stringify(toApiConnection(connection)) }); },
  async deleteConnection(projectId: string, connectionId: string) { return request(`/projects/${projectId}/connections/${connectionId}`, { method: 'DELETE' }); },
  async updateComponent(projectId: string, component: ComponentEntity) { return request(`/projects/${projectId}/components/${component.id}`, { method: 'PUT', body: JSON.stringify(toApi(component)) }); },
  /** Field-level writes: they cannot overwrite another client's change to other fields. */
  async setTransform(projectId: string, component: ComponentEntity) {
    const rotation3 = component.rotation3 ?? [0, component.rotation, 0];
    return request(`/projects/${projectId}/components/${component.id}/transform`, { method: 'PATCH', body: JSON.stringify({ position: component.position, rotation: rotation3[1], rotation3 }) });
  },
  async setValve(projectId: string, componentId: string, open: boolean) { return request(`/projects/${projectId}/components/${componentId}/valve`, { method: 'PATCH', body: JSON.stringify({ open }) }); },
  async deleteComponent(projectId: string, componentId: string) { return request(`/projects/${projectId}/components/${componentId}`, { method: 'DELETE' }); },
  /** Subscribe to project events, reconnecting with back-off. onOpen runs on every (re)connect. */
  subscribe(projectId: string, onEvent: (event: ApiEvent) => void, onError: () => void, onOpen?: () => void) {
    unsubscribe?.();
    let closed = false, attempt = 0, timer: ReturnType<typeof setTimeout> | undefined;
    const open = () => {
      const current = new WebSocket(`${socketUrl}/ws/projects/${projectId}`);
      socket = current;
      current.onopen = () => { attempt = 0; onOpen?.(); };
      current.onmessage = message => {
        let event: ApiEvent;
        try { event = JSON.parse(message.data) as ApiEvent; } catch { return; }
        onEvent(event);
      };
      current.onclose = () => {
        if (closed) return;
        onError();
        timer = setTimeout(open, Math.min(10_000, 500 * 2 ** attempt++));
      };
    };
    open();
    const stop = () => { closed = true; clearTimeout(timer); socket?.close(); socket = null; if (unsubscribe === stop) unsubscribe = null; };
    unsubscribe = stop;
    return stop;
  },
  /** Send a client event in the v1 envelope; the service relays it to every subscriber. */
  send(projectId: string, type: string, payload: Record<string, unknown>) {
    if (socket?.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify({ version: 1, type, project_id: projectId, payload }));
    return true;
  },
  fromComponent(component: ApiComponent) { return fromApi(component); },
  fromSimulation(result: ApiSimulation) { return fromApiSimulation(result); },
  fromConnection(connection: ApiConnection) { return fromApiConnection(connection); },
  fromProject(project: ApiProject) { return { projectName: project.name, components: project.components.map(fromApi), connections: project.connections.map(fromApiConnection), pressure: project.source_pressure }; },
};
