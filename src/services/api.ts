import type { ComponentEntity, Connection } from '../domain/types';
import type { Diagnostic } from '../domain/simulation';

const defaultApiUrl = typeof window === 'undefined'
  ? 'http://localhost:8000'
  : `${window.location.protocol}//${window.location.hostname}:8000`;
const baseUrl = (import.meta.env.VITE_API_URL ?? defaultApiUrl).replace(/\/$/, '');
const socketUrl = baseUrl.replace(/^http/, 'ws');
let socket: WebSocket | null = null;
const seedsInProgress = new Map<string, Promise<void>>();

type ApiComponent = Omit<ComponentEntity, 'maxPressure' | 'pressureLoss' | 'flowResistance' | 'pressure' | 'flow' | 'status'> & {
  max_pressure: number; pressure_loss: number; flow_resistance: number;
  pressure?: number; flow?: number; status?: ComponentEntity['status'];
  properties?: Record<string, unknown>;
};
type ApiConnection = { id: string; from_component: string; from_port: string; to_component: string; to_port: string };
type ApiProject = { id: string; name: string; source_pressure: number; components: ApiComponent[]; connections: ApiConnection[] };
type ApiDiagnostic = { root_cause: ApiComponent | null; secondary_effects: ApiComponent[]; message: string; recommendation: string };
type ApiSimulation = { components: ApiComponent[]; diagnostic: ApiDiagnostic; leaks?: SimulatedLeak[] };
export type SimulatedLeak = { component_id: string; port_id: string; position: [number, number, number]; pressure: number; kind?: 'leak' | 'outlet' | 'break' };
export type ApiEvent = { version?: number; type: string; project_id?: string; payload?: ApiSimulation };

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
    response = await fetch(`${baseUrl}${path}`, { headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) }, ...init });
  } catch {
    throw new Error(`Can't reach the PipeLab API at ${baseUrl}. Start it with docker compose up (see README).`);
  }
  if (!response.ok) throw new Error(`API ${response.status}: ${await response.text()}`);
  return response.json() as Promise<T>;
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
  async updateComponent(projectId: string, component: ComponentEntity) { return request(`/projects/${projectId}/components/${component.id}`, { method: 'PUT', body: JSON.stringify(toApi(component)) }); },
  async deleteComponent(projectId: string, componentId: string) { return request(`/projects/${projectId}/components/${componentId}`, { method: 'DELETE' }); },
  subscribe(projectId: string, onEvent: (event: ApiEvent) => void, onError: () => void, onOpen?: () => void) {
    socket?.close();
    socket = new WebSocket(`${socketUrl}/ws/projects/${projectId}`);
    socket.onmessage = event => onEvent(JSON.parse(event.data) as ApiEvent);
    socket.onerror = onError;
    socket.onopen = () => onOpen?.();
    return () => { socket?.close(); socket = null; };
  },
  /** Send a client event in the v1 envelope; the service relays it to every subscriber. */
  send(projectId: string, type: string, payload: Record<string, unknown>) {
    if (socket?.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify({ version: 1, type, project_id: projectId, payload }));
    return true;
  },
  fromComponent(component: ApiComponent) { return fromApi(component); },
  fromSimulation(result: ApiSimulation) { return fromApiSimulation(result); },
  fromProject(project: ApiProject) { return { components: project.components.map(fromApi), connections: project.connections.map(fromApiConnection), pressure: project.source_pressure }; },
};
