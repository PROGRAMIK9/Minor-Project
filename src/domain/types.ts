export type Vec3 = [number, number, number];
export type ComponentType =
  | "tank"
  | "pipe"
  | "curved-pipe"
  | "valve"
  | "tap"
  | "tee"
  | "check-valve"
  | "flow-meter"
  | "pressure-gauge"
  | "cap"
  | "custom";
export type Status = "normal" | "warning" | "failed" | "repaired";
export interface StatusReason {
  kind: "pressure" | "velocity" | "health";
  level: "warning" | "failed";
  text: string;
}
export interface PortDefinition {
  id: string;
  direction: "input" | "output" | "bidirectional";
  position: Vec3;
  vector: Vec3;
  diameter: number;
}
export interface ComponentDefinition {
  type: ComponentType;
  name: string;
  category: string;
  model: string;
  ports: PortDefinition[];
  properties: Record<string, unknown>;
}
export interface ComponentEntity {
  id: string;
  type: ComponentType;
  name: string;
  position: Vec3;
  rotation: number;
  rotation3?: Vec3;
  material: string;
  diameter: number;
  length: number;
  maxPressure: number;
  pressureLoss: number;
  flowResistance: number;
  open: boolean;
  opening: number;
  ports: PortDefinition[];
  status: Status;
  /** Why the status is what it is; one entry per limit exceeded. */
  statusReasons?: StatusReason[];
  /** psi at the part's upstream port. */
  pressure: number;
  /** L/min through the part. */
  flow: number;
  /** m/s in the bore. */
  velocity?: number;
  /** psi lost across the part. */
  headloss?: number;
  /** 1 when water runs from the first port to the second, -1 the other way, 0 still. */
  flowDirection?: number;
  fluid?: string;
  ageDays?: number;
  health?: number;
  lifeDays?: number;
  customAssetId?: string;
  /** Server revision this copy reflects; sent back as If-Match. */
  revision?: number;
  /** Who wrote that revision. */
  origin?: { client_id?: string; kind?: string; name?: string };
}
export interface CustomAsset {
  id: string;
  name: string;
  material: string;
  maxPressure: number;
  description: string;
  ageDays?: number;
  format?: "glb" | "obj" | "fbx";
  fileName?: string;
  dataUrl?: string;
}
export interface Connection {
  id: string;
  fromComponent: string;
  fromPort: string;
  toComponent: string;
  toPort: string;
}
